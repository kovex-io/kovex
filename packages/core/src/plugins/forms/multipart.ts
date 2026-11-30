import type { BodyCodec } from '../content-negotiation/content-negotiation.ts'
import { LineBreak } from '../../http/protocol.ts'
import { CharCode } from '../../support/text/char-code.ts'
import { Encoding } from '../../support/text/encoding.ts'
import { MediaType } from '../../support/http/media-type.ts'
import { NOT_FOUND } from '../../support/text/index-of.ts'
import { isPollutionKey } from '../../support/schema/safe-json.ts'
import { appendFormValue } from '../../support/http/urlencoded.ts'
import { FORM_CSRF_FIELD, MultipartDefaults, type MultipartOptions } from './form-limits.ts'
import { MultipartMessage } from './forms-messages.ts'
import { MultipartError, parsePartHeaders, readParameters, type PartHeaders } from './part-headers.ts'
import type { UploadedFile } from './uploaded-file.ts'

const BOUNDARY_PARAMETER = 'boundary'
const LONGEST_BOUNDARY = 70
const BOUNDARY_LENGTH = { shortest: 1, longest: LONGEST_BOUNDARY } as const
const DASHES = '--'
const DELIMITER_PREFIX = `${LineBreak.Crlf.toString(Encoding.Latin1)}${DASHES}`
const MARKER_LENGTH = 2
const EMPTY_FILENAME = ''

export interface Part extends PartHeaders {
  /** A view into the request body, not a copy. */
  readonly content: Buffer
}

type FormValue = string | UploadedFile

/** The boundary parameter of a multipart Content-Type, one to 70 characters. */
export function boundaryOf(contentType: string): string {
  const boundary = readParameters(contentType).parameters.get(BOUNDARY_PARAMETER)
  if (boundary === undefined) throw new MultipartError(MultipartMessage.missingBoundary)
  if (boundary.length < BOUNDARY_LENGTH.shortest || boundary.length > BOUNDARY_LENGTH.longest) {
    throw new MultipartError(MultipartMessage.invalidBoundaryLength(BOUNDARY_LENGTH.shortest, BOUNDARY_LENGTH.longest))
  }
  return boundary
}

const isMarkerAt = (body: Buffer, at: number, first: number, second: number): boolean => body[at] === first && body[at + 1] === second

const isClosingDashes = (body: Buffer, at: number): boolean => isMarkerAt(body, at, CharCode.Hyphen, CharCode.Hyphen)
const isLineBreak = (body: Buffer, at: number): boolean => isMarkerAt(body, at, CharCode.CarriageReturn, CharCode.LineFeed)

// Every search starts where the last ended, so the body is scanned once; the header search looks no further than the
// limit, so a part that never ends its headers costs at most that much.
function headerEnd(body: Buffer, from: number, maxPartHeaderBytes: number): number {
  const window = body.subarray(from, from + MARKER_LENGTH + maxPartHeaderBytes + LineBreak.EndOfHead.length)
  const found = window.indexOf(LineBreak.EndOfHead)
  if (found === NOT_FOUND) throw new MultipartError(MultipartMessage.partHeadersUnfinished(maxPartHeaderBytes))
  return from + found
}

function openingDelimiterEnd(body: Buffer, boundary: string): number {
  const opening = Buffer.from(`${DASHES}${boundary}`, Encoding.Latin1)
  if (!opening.equals(body.subarray(0, opening.length))) throw new MultipartError(MultipartMessage.noOpeningDelimiter)
  return opening.length
}

/**
 * The parts of a multipart body, one at a time, in order. Content is a view into `body`. It throws `MultipartError`
 * when the body breaks the format, after having given the parts before the break.
 */
export function* multipartParts(body: Buffer, boundary: string, maxPartHeaderBytes: number): Generator<Part> {
  const delimiter = Buffer.from(`${DELIMITER_PREFIX}${boundary}`, Encoding.Latin1)
  let cursor = openingDelimiterEnd(body, boundary)
  while (!isClosingDashes(body, cursor)) {
    if (!isLineBreak(body, cursor)) throw new MultipartError(MultipartMessage.junkAfterDelimiter)
    const headersAt = headerEnd(body, cursor, maxPartHeaderBytes)
    const headersFrom = cursor + MARKER_LENGTH
    const headers = parsePartHeaders(headersAt >= headersFrom ? body.toString(Encoding.Utf8, headersFrom, headersAt) : '')
    const contentFrom = headersAt + LineBreak.EndOfHead.length
    const contentEnd = body.indexOf(delimiter, contentFrom)
    if (contentEnd === NOT_FOUND) throw new MultipartError(MultipartMessage.noClosingDelimiter)
    yield { ...headers, content: body.subarray(contentFrom, contentEnd) }
    cursor = contentEnd + delimiter.length
  }
}

interface ResolvedLimits {
  readonly maxFiles: number
  readonly maxFields: number
  readonly maxPartHeaderBytes: number
}

function resolvedLimits(options: MultipartOptions): ResolvedLimits {
  const limits = { ...MultipartDefaults, ...options }
  for (const [name, limit] of Object.entries(limits)) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError(MultipartMessage.invalidLimit(name))
  }
  return limits
}

/** Counts the parts of one body against the limits; a part is counted whether or not it is kept. */
class PartBudget {
  readonly #limits: ResolvedLimits
  #files = 0
  #fields = 0

  constructor(limits: ResolvedLimits) {
    this.#limits = limits
  }

  take(part: Part): void {
    if (part.filename === undefined) this.#fields += 1
    else this.#files += 1
    if (this.#files > this.#limits.maxFiles) throw new MultipartError(MultipartMessage.tooManyFiles(this.#limits.maxFiles))
    if (this.#fields > this.#limits.maxFields) throw new MultipartError(MultipartMessage.tooManyFields(this.#limits.maxFields))
  }
}

function valueOf(part: Part): FormValue | undefined {
  if (part.filename === undefined) return part.content.toString(Encoding.Utf8)
  if (part.filename === EMPTY_FILENAME) {
    if (part.content.length > 0) throw new MultipartError(MultipartMessage.emptyFilename)
    return undefined
  }
  return { filename: part.filename, contentType: part.contentType ?? MediaType.OctetStream, size: part.content.length, data: part.content }
}

function parseMultipart(body: Buffer, contentType: string, limits: ResolvedLimits): Record<string, FormValue | FormValue[]> {
  const fields: Record<string, FormValue | FormValue[]> = Object.create(null)
  const budget = new PartBudget(limits)
  for (const part of multipartParts(body, boundaryOf(contentType), limits.maxPartHeaderBytes)) {
    budget.take(part)
    if (isPollutionKey(part.name)) throw new MultipartError(MultipartMessage.forbiddenKey)
    const value = part.name === FORM_CSRF_FIELD ? undefined : valueOf(part)
    if (value !== undefined) appendFormValue(fields, part.name, value)
  }
  return fields
}

/**
 * Parses `multipart/form-data` bodies for ContentNegotiation. A text part is a string read as UTF-8; a part with a
 * filename is an `UploadedFile` whose `data` is a view into the request body. A repeated name is a list in order.
 */
export function multipartCodec(options: MultipartOptions = {}): BodyCodec {
  const limits = resolvedLimits(options)
  return {
    contentType: MediaType.Multipart,
    textValues: true,
    parse: (body, contentType) => parseMultipart(body, contentType, limits)
  }
}

/**
 * The text of the first part named `name`; `undefined` when it is absent, is a file, the body breaks the format before
 * it, or it comes after more parts than the default limits allow.
 */
export function multipartField(body: Buffer, name: string, contentType: string): string | undefined {
  const budget = new PartBudget(MultipartDefaults)
  try {
    for (const part of multipartParts(body, boundaryOf(contentType), MultipartDefaults.maxPartHeaderBytes)) {
      budget.take(part)
      if (part.name === name) return part.filename === undefined ? part.content.toString(Encoding.Utf8) : undefined
    }
    return undefined
  } catch (error: unknown) {
    if (error instanceof MultipartError) return undefined
    throw error
  }
}
