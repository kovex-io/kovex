import { HttpStatus, STATUS_TEXT } from '../support/http/status.ts'

export const HttpVersion = {
  Http10: 'HTTP/1.0',
  Http11: 'HTTP/1.1'
} as const

export const HttpMinorVersion = {
  Http10: 0,
  Http11: 1
} as const

export type MinorVersion = (typeof HttpMinorVersion)[keyof typeof HttpMinorVersion]

export const LineBreak = {
  Crlf: Buffer.from('\r\n'),
  EndOfHead: Buffer.from('\r\n\r\n')
} as const

export const ContinueResponse =
  `${HttpVersion.Http11} ${HttpStatus.Continue} ${STATUS_TEXT[HttpStatus.Continue]}${LineBreak.EndOfHead}`

export const SocketEvent = {
  Data: 'data',
  End: 'end',
  Error: 'error',
  Finish: 'finish',
  Drain: 'drain',
  Close: 'close'
} as const

export const ServerEvent = {
  Error: 'error',
  CheckContinue: 'checkContinue'
} as const

export { HEADER_LIST_SEPARATOR } from '../support/http/header-list.ts'

/** Repeated `Cookie` lines are one cookie string, whose pairs are separated this way (RFC 6265). */
export const COOKIE_LIST_SEPARATOR = '; '

/** An HTTP token (RFC 9110): a method or a field name. */
export const HTTP_TOKEN_PATTERN = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/

// The head is written as Latin-1, which truncates a wider character to its low byte, so "č" (U+010D) would become "\r".
export const ILLEGAL_HEADER_VALUE_CHARACTER = /[^\t\x20-\x7e\x80-\xff]/
