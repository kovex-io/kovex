import { CharCode, SPACE } from '../support/text/char-code.ts'
import { absoluteFormSchemeOf } from '../support/http/request-target.ts'
import { HeaderValue, HttpHeader } from '../support/http/http-header.ts'
import { ParserDefaults } from '../http/defaults.ts'
import type { ParserLimits } from './limits.ts'
import { parseError } from './parse-error.ts'
import type { BodyLimitFor, RequestHead } from '../http/transport.ts'
import { COOKIE_LIST_SEPARATOR, HEADER_LIST_SEPARATOR, HTTP_TOKEN_PATTERN, HttpMinorVersion, HttpVersion, LineBreak, type MinorVersion } from '../http/protocol.ts'

export const BodyFramingKind = {
  None: 'no-body',
  Fixed: 'fixed-length-body',
  Chunked: 'chunked-transfer-body'
} as const

export type BodyFraming =
  | { kind: (typeof BodyFramingKind)['None'] }
  | { kind: (typeof BodyFramingKind)['Fixed']; length: number }
  | { kind: (typeof BodyFramingKind)['Chunked']; bodyLimit: number }

export type FieldSection = 'header' | 'trailer'

const LINE_SEPARATOR = LineBreak.Crlf.toString()
const FIELD_NAME_VALUE_SEPARATOR = ':'
const LIST_VALUE_SEPARATOR = ','
const ANY_TARGET = '*'
const REQUEST_LINE_FIELD_COUNT = 3

const TOKEN = HTTP_TOKEN_PATTERN
const REQUEST_TARGET_CHARACTERS = /^[\x21-\x7e]+$/
const FIELD_VALUE_CHARACTERS = /^[\t\x20-\x7e\x80-\xff]*$/
// A NUL, or a CR or LF that is not part of a CRLF pair. Matching in place avoids copying the whole head first.
const CONTROL_CHARACTERS = /\0|\r(?!\n)|(?<!\r)\n/
const HTTP_VERSION_SHAPE = /^HTTP\/\d\.\d$/
const CONTENT_LENGTH = new RegExp(`^\\d{1,${ParserDefaults.maxContentLengthDigits}}$`)

const HeadParseMessage = {
  ControlCharacter: 'Invalid control character in header',
  MalformedRequestLine: 'Malformed request line',
  InvalidMethod: 'Invalid method',
  InvalidTarget: 'Invalid request target',
  MalformedVersion: 'Malformed HTTP version',
  DuplicateHost: 'Duplicate Host header',
  DuplicateTransferEncoding: 'Duplicate Transfer-Encoding header',
  ConflictingContentLength: 'Conflicting Content-Length headers',
  MissingHost: 'Missing Host header',
  TransferEncodingInHttp10: `Transfer-Encoding is not valid in ${HttpVersion.Http10}`,
  TransferEncodingWithContentLength: 'Both Transfer-Encoding and Content-Length present',
  UnsupportedTransferEncoding: 'Unsupported Transfer-Encoding',
  InvalidContentLength: 'Invalid Content-Length',
  malformedField: (section: FieldSection): string => `Malformed ${section} field`,
  invalidName: (section: FieldSection): string => `Invalid ${section} name`,
  invalidValue: (section: FieldSection): string => `Invalid ${section} value`,
  obsoleteFolding: (section: FieldSection): string => `Obsolete line folding in ${section}`
} as const

const NO_BODY: BodyFraming = { kind: BodyFramingKind.None }

const MINOR_VERSION_BY_PROTOCOL = new Map<string, MinorVersion>([
  [HttpVersion.Http10, HttpMinorVersion.Http10],
  [HttpVersion.Http11, HttpMinorVersion.Http11]
])

type Headers = Record<string, string>

export function parseRequestHead(text: string, limits: ParserLimits, bodyLimitFor?: BodyLimitFor): { head: RequestHead; framing: BodyFraming } {
  rejectControlCharacters(text)
  const [requestLine = '', ...fieldLines] = text.split(LINE_SEPARATOR)
  const { method, target, version } = parseRequestLine(requestLine, limits)
  if (fieldLines.length > limits.maxHeaders) throw parseError.tooManyHeaders()

  const headers = parseHeaderFields(fieldLines)
  requireHostForHttp11(version, headers)

  const bodyLimit = bodyLimitOf(headers, limits, bodyLimitFor, method, target)
  const framing = resolveBodyFraming(version, headers, bodyLimit)
  const hasBody = framing.kind !== BodyFramingKind.None
  const expectContinue = hasBody && version === HttpMinorVersion.Http11 && asksForContinue(headers)
  const keepAlive = isKeepAlive(version, headers)

  return { head: { method, target, version, headers, keepAlive, expectContinue, hasBody }, framing }
}

export function validateTrailerField(line: string): void {
  splitFieldLine(line, 'trailer')
}

function rejectControlCharacters(text: string): void {
  if (CONTROL_CHARACTERS.test(text)) {
    throw parseError.badRequest(HeadParseMessage.ControlCharacter)
  }
}

function parseRequestLine(line: string, limits: ParserLimits): { method: string; target: string; version: MinorVersion } {
  const fields = line.split(SPACE)
  const [method, target, protocol] = fields
  if (fields.length !== REQUEST_LINE_FIELD_COUNT || method === undefined || target === undefined || protocol === undefined) {
    throw parseError.badRequest(HeadParseMessage.MalformedRequestLine)
  }
  requireValidMethod(method)
  requireValidTarget(target, limits)
  return { method, target, version: parseProtocolVersion(protocol) }
}

function requireValidMethod(method: string): void {
  if (method.length > ParserDefaults.maxMethodLength || !TOKEN.test(method)) throw parseError.badRequest(HeadParseMessage.InvalidMethod)
}

function requireValidTarget(target: string, limits: ParserLimits): void {
  if (target.length > limits.maxUriBytes) throw parseError.uriTooLong()
  const hasKnownForm = target.charCodeAt(0) === CharCode.Slash || target === ANY_TARGET || absoluteFormSchemeOf(target) !== undefined
  if (!REQUEST_TARGET_CHARACTERS.test(target) || !hasKnownForm) {
    throw parseError.badRequest(HeadParseMessage.InvalidTarget)
  }
}

function parseProtocolVersion(protocol: string): MinorVersion {
  const version = MINOR_VERSION_BY_PROTOCOL.get(protocol)
  if (version !== undefined) return version
  if (HTTP_VERSION_SHAPE.test(protocol)) throw parseError.versionNotSupported()
  throw parseError.badRequest(HeadParseMessage.MalformedVersion)
}

function parseHeaderFields(lines: string[]): Headers {
  const headers: Headers = Object.create(null)
  for (const line of lines) {
    const { name, value } = splitFieldLine(line, 'header')
    recordHeader(headers, name.toLowerCase(), value)
  }
  return headers
}

function splitFieldLine(line: string, section: FieldSection): { name: string; value: string } {
  rejectObsoleteFolding(line, section)
  const separatorIndex = line.indexOf(FIELD_NAME_VALUE_SEPARATOR)
  if (separatorIndex <= 0) throw parseError.badRequest(HeadParseMessage.malformedField(section))
  const name = line.slice(0, separatorIndex)
  if (!TOKEN.test(name)) throw parseError.badRequest(HeadParseMessage.invalidName(section))
  const value = trimOptionalWhitespace(line.slice(separatorIndex + 1))
  if (!FIELD_VALUE_CHARACTERS.test(value)) throw parseError.badRequest(HeadParseMessage.invalidValue(section))
  return { name, value }
}

// Only SP and HTAB are optional whitespace (RFC 9110). String.trim would also strip NBSP and other Unicode spaces.
function trimOptionalWhitespace(value: string): string {
  let start = 0
  let end = value.length
  while (start < end && isOptionalWhitespace(value.charCodeAt(start))) start++
  while (end > start && isOptionalWhitespace(value.charCodeAt(end - 1))) end--
  return start === 0 && end === value.length ? value : value.slice(start, end)
}

const isOptionalWhitespace = (code: number): boolean => code === CharCode.Space || code === CharCode.Tab

function rejectObsoleteFolding(line: string, section: FieldSection): void {
  const firstCharacter = line.charCodeAt(0)
  if (firstCharacter === CharCode.Space || firstCharacter === CharCode.Tab) {
    throw parseError.badRequest(HeadParseMessage.obsoleteFolding(section))
  }
}

function recordHeader(headers: Headers, name: string, value: string): void {
  const previous = headers[name]
  if (previous === undefined) {
    headers[name] = value
  } else if (name === HttpHeader.ContentLength) {
    rejectConflictingContentLength(previous, value)
  } else if (name === HttpHeader.Host) {
    throw parseError.badRequest(HeadParseMessage.DuplicateHost)
  } else if (name === HttpHeader.TransferEncoding) {
    throw parseError.badRequest(HeadParseMessage.DuplicateTransferEncoding)
  } else {
    headers[name] = previous + listSeparatorFor(name) + value
  }
}

const listSeparatorFor = (name: string): string => (name === HttpHeader.Cookie ? COOKIE_LIST_SEPARATOR : HEADER_LIST_SEPARATOR)

function rejectConflictingContentLength(previous: string, value: string): void {
  if (previous !== value) throw parseError.badRequest(HeadParseMessage.ConflictingContentLength)
}

function requireHostForHttp11(version: MinorVersion, headers: Headers): void {
  if (version === HttpMinorVersion.Http11 && headers[HttpHeader.Host] === undefined) {
    throw parseError.badRequest(HeadParseMessage.MissingHost)
  }
}

// A route is looked up only for a request that declares a body, so a GET costs nothing extra.
function bodyLimitOf(headers: Headers, limits: ParserLimits, bodyLimitFor: BodyLimitFor | undefined, method: string, target: string): number {
  const declaresBody = headers[HttpHeader.TransferEncoding] !== undefined || headers[HttpHeader.ContentLength] !== undefined
  return (declaresBody ? bodyLimitFor?.(method, target) : undefined) ?? limits.maxBodyBytes
}

function resolveBodyFraming(version: MinorVersion, headers: Headers, bodyLimit: number): BodyFraming {
  const transferEncoding = headers[HttpHeader.TransferEncoding]
  const contentLength = headers[HttpHeader.ContentLength]
  if (transferEncoding !== undefined) return chunkedFraming(version, transferEncoding, contentLength, bodyLimit)
  if (contentLength !== undefined) return fixedFraming(contentLength, bodyLimit)
  return NO_BODY
}

function chunkedFraming(version: MinorVersion, transferEncoding: string, contentLength: string | undefined, bodyLimit: number): BodyFraming {
  if (version === HttpMinorVersion.Http10) throw parseError.badRequest(HeadParseMessage.TransferEncodingInHttp10)
  if (contentLength !== undefined) throw parseError.badRequest(HeadParseMessage.TransferEncodingWithContentLength)
  if (transferEncoding.toLowerCase() !== HeaderValue.Chunked) throw parseError.notImplemented(HeadParseMessage.UnsupportedTransferEncoding)
  return { kind: BodyFramingKind.Chunked, bodyLimit }
}

function fixedFraming(contentLength: string, bodyLimit: number): BodyFraming {
  if (!CONTENT_LENGTH.test(contentLength)) throw parseError.badRequest(HeadParseMessage.InvalidContentLength)
  const length = Number(contentLength)
  if (length > bodyLimit) throw parseError.bodyTooLarge()
  return length === 0 ? NO_BODY : { kind: BodyFramingKind.Fixed, length }
}

// Scans the comma-separated list in place, so a keep-alive request allocates no token array.
function listHasToken(list: string, token: string): boolean {
  for (let start = 0; ;) {
    const separator = list.indexOf(LIST_VALUE_SEPARATOR, start)
    const end = separator === -1 ? list.length : separator
    if (list.slice(start, end).trim() === token) return true
    if (separator === -1) return false
    start = separator + 1
  }
}

function hasConnectionToken(headers: Headers, token: string): boolean {
  const connection = headers[HttpHeader.Connection]
  return connection !== undefined && listHasToken(connection.toLowerCase(), token)
}

function isKeepAlive(version: MinorVersion, headers: Headers): boolean {
  return version === HttpMinorVersion.Http11
    ? !hasConnectionToken(headers, HeaderValue.Close)
    : hasConnectionToken(headers, HeaderValue.KeepAlive)
}

function asksForContinue(headers: Headers): boolean {
  return headers[HttpHeader.Expect]?.toLowerCase() === HeaderValue.Continue100
}
