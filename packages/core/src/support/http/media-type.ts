/** Bare media types, for matching incoming `Content-Type` / `Accept`. */
export const MediaType = {
  Json: 'application/json',
  ProblemJson: 'application/problem+json',
  Text: 'text/plain',
  Html: 'text/html',
  OctetStream: 'application/octet-stream',
  Form: 'application/x-www-form-urlencoded',
  Multipart: 'multipart/form-data'
} as const

export type MediaType = (typeof MediaType)[keyof typeof MediaType]

/** The parameter that marks a text media type as UTF-8. */
export const CHARSET_UTF8 = '; charset=utf-8'

/** Full `Content-Type` header values for the replies Kovex produces. */
export const ContentType = {
  Json: `${MediaType.Json}${CHARSET_UTF8}`,
  ProblemJson: MediaType.ProblemJson,
  Text: `${MediaType.Text}${CHARSET_UTF8}`,
  Html: `${MediaType.Html}${CHARSET_UTF8}`,
  OctetStream: MediaType.OctetStream
} as const

export type ContentType = (typeof ContentType)[keyof typeof ContentType]
