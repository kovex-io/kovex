import { LineBreak } from '../../http/protocol.ts'
import { Encoding } from '../../support/text/encoding.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { NOT_FOUND } from '../../support/text/index-of.ts'
import { MediaRangeSyntax } from '../../support/http/media-range.ts'
import { MAX_HEADER_PARAMETERS } from './form-limits.ts'
import { MultipartMessage } from './forms-messages.ts'

/** A multipart body or part that breaks the format; the request is a 400 and the message names the rule, never the input. */
export class MultipartError extends Error {}

const HeaderSyntax = {
  NameSeparator: ':',
  ValueSeparator: '=',
  Quote: '"',
  Escape: '\\',
  PathSeparators: ['/', '\\']
} as const

const DISPOSITION_HEADER = 'content-disposition'
const FORM_DATA = 'form-data'
const NAME_PARAMETER = 'name'
const FILENAME_PARAMETER = 'filename'
const EMPTY_TEXT = ''
const WHITESPACE = /\s/
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/
const SPOOFING_CHARACTERS = /[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/
const DOT_SEGMENTS: ReadonlySet<string> = new Set(['.', '..'])
const HEADER_LINE_SEPARATOR = LineBreak.Crlf.toString(Encoding.Latin1)

export interface HeaderParameters {
  readonly value: string
  readonly parameters: ReadonlyMap<string, string>
}

/** Reads `value; key=token; key="quoted"` one character run at a time, so no input can make it backtrack. */
class ParameterReader {
  readonly #text: string
  #position = 0
  #segments = 0

  constructor(text: string) {
    this.#text = text
  }

  read(): HeaderParameters {
    const end = this.#text.indexOf(MediaRangeSyntax.ParameterSeparator)
    const value = (end === NOT_FOUND ? this.#text : this.#text.slice(0, end)).trim()
    this.#position = end === NOT_FOUND ? this.#text.length : end + 1
    const parameters = new Map<string, string>()
    while (this.#position < this.#text.length) this.#readInto(parameters)
    return { value, parameters }
  }

  #readInto(parameters: Map<string, string>): void {
    this.#segments += 1
    if (this.#segments > MAX_HEADER_PARAMETERS) throw new MultipartError(MultipartMessage.tooManyParameters(MAX_HEADER_PARAMETERS))
    const keyEnd = this.#nextOf(HeaderSyntax.ValueSeparator, MediaRangeSyntax.ParameterSeparator)
    const key = this.#text.slice(this.#position, keyEnd).trim().toLowerCase()
    if (this.#text[keyEnd] !== HeaderSyntax.ValueSeparator) {
      this.#position = keyEnd + 1
      return
    }
    this.#position = keyEnd + 1
    const value = this.#readValue()
    if (parameters.has(key)) throw new MultipartError(MultipartMessage.repeatedParameter)
    parameters.set(key, value)
  }

  #nextOf(...stops: readonly string[]): number {
    const found = stops.map((stop) => this.#text.indexOf(stop, this.#position)).filter((at) => at !== NOT_FOUND)
    return found.length === 0 ? this.#text.length : Math.min(...found)
  }

  #readValue(): string {
    while (WHITESPACE.test(this.#text.charAt(this.#position))) this.#position += 1
    if (this.#text[this.#position] === HeaderSyntax.Quote) return this.#readQuoted()
    const end = this.#nextOf(MediaRangeSyntax.ParameterSeparator)
    const value = this.#text.slice(this.#position, end).trim()
    this.#position = end + 1
    return value
  }

  #readQuoted(): string {
    let value = EMPTY_TEXT
    this.#position += 1
    while (this.#position < this.#text.length) {
      const character = this.#text.charAt(this.#position)
      this.#position += 1
      if (character === HeaderSyntax.Quote) return this.#finishQuoted(value)
      const escapesQuote = character === HeaderSyntax.Escape && this.#text[this.#position] === HeaderSyntax.Quote
      if (escapesQuote) this.#position += 1
      value += escapesQuote ? HeaderSyntax.Quote : character
    }
    throw new MultipartError(MultipartMessage.unterminatedQuote)
  }

  #finishQuoted(value: string): string {
    const end = this.#nextOf(MediaRangeSyntax.ParameterSeparator)
    if (this.#text.slice(this.#position, end).trim() !== EMPTY_TEXT) throw new MultipartError(MultipartMessage.textAfterQuote)
    this.#position = end + 1
    return value
  }
}

/** The leading value of a header and its parameters (`boundary`, `name`, `filename`), quoted or bare. A repeated parameter is refused. */
export function readParameters(headerValue: string): HeaderParameters {
  return new ParameterReader(headerValue).read()
}

export interface PartHeaders {
  readonly name: string
  /** `undefined` for a text field; for a file, its last path segment (possibly empty). */
  readonly filename: string | undefined
  readonly contentType: string | undefined
}

function lastSegment(path: string): string {
  const cut = Math.max(...HeaderSyntax.PathSeparators.map((separator) => path.lastIndexOf(separator)))
  return path.slice(cut + 1)
}

function assertNoControlCharacters(text: string): void {
  if (CONTROL_CHARACTERS.test(text)) throw new MultipartError(MultipartMessage.controlCharacter)
}

function safeFilename(sent: string): string {
  assertNoControlCharacters(sent)
  if (SPOOFING_CHARACTERS.test(sent)) throw new MultipartError(MultipartMessage.spoofingCharacter)
  const filename = lastSegment(sent)
  if (filename === EMPTY_TEXT && sent !== EMPTY_TEXT) throw new MultipartError(MultipartMessage.emptyFilename)
  if (DOT_SEGMENTS.has(filename)) throw new MultipartError(MultipartMessage.dotFilename)
  return filename
}

function dispositionOf(header: string): Pick<PartHeaders, 'name' | 'filename'> {
  const { value, parameters } = readParameters(header)
  if (value.toLowerCase() !== FORM_DATA) throw new MultipartError(MultipartMessage.notFormData)
  const name = parameters.get(NAME_PARAMETER)
  if (name === undefined || name === EMPTY_TEXT) throw new MultipartError(MultipartMessage.missingName)
  assertNoControlCharacters(name)
  const filename = parameters.get(FILENAME_PARAMETER)
  return { name, filename: filename === undefined ? undefined : safeFilename(filename) }
}

type HeaderLines = Map<string, string>

function headerLines(block: string): HeaderLines {
  const lines: HeaderLines = new Map()
  for (const line of block.split(HEADER_LINE_SEPARATOR)) {
    const separator = line.indexOf(HeaderSyntax.NameSeparator)
    if (separator < 1) throw new MultipartError(MultipartMessage.malformedHeaderLine)
    const name = line.slice(0, separator).trim().toLowerCase()
    if (lines.has(name)) throw new MultipartError(MultipartMessage.repeatedHeader)
    lines.set(name, line.slice(separator + 1).trim())
  }
  return lines
}

/** Reads the header block of one part (text between the delimiter line and the blank line). */
export function parsePartHeaders(block: string): PartHeaders {
  const lines = headerLines(block)
  const disposition = lines.get(DISPOSITION_HEADER)
  if (disposition === undefined) throw new MultipartError(MultipartMessage.notFormData)
  const contentType = lines.get(HttpHeader.ContentType)
  if (contentType !== undefined) assertNoControlCharacters(contentType)
  return { ...dispositionOf(disposition), contentType }
}
