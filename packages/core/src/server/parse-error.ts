import { HttpStatus } from '../support/http/status.ts'

export class HttpParseError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'HttpParseError'
    this.status = status
  }
}

export const parseError = {
  badRequest: (message: string) => new HttpParseError(HttpStatus.BadRequest, message),
  notImplemented: (message: string) => new HttpParseError(HttpStatus.NotImplemented, message),
  versionNotSupported: () => new HttpParseError(HttpStatus.HttpVersionNotSupported, 'HTTP version not supported'),
  uriTooLong: () => new HttpParseError(HttpStatus.UriTooLong, 'Request target too long'),
  bodyTooLarge: () => new HttpParseError(HttpStatus.ContentTooLarge, 'Request body too large'),
  headerSectionTooLarge: () => new HttpParseError(HttpStatus.RequestHeaderFieldsTooLarge, 'Request header section too large'),
  tooManyHeaders: () => new HttpParseError(HttpStatus.RequestHeaderFieldsTooLarge, 'Too many header fields'),
  trailersTooLarge: () => new HttpParseError(HttpStatus.RequestHeaderFieldsTooLarge, 'Trailers too large'),
  chunkLineTooLong: () => new HttpParseError(HttpStatus.BadRequest, 'Chunk size line too long')
} as const
