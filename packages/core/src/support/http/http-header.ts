/** Header names as they appear in Kovex's lower-cased header maps: `headers[HttpHeader.ContentType]`. */
export const HttpHeader = {
  Accept: 'accept',
  AcceptEncoding: 'accept-encoding',
  ContentEncoding: 'content-encoding',
  CacheControl: 'cache-control',
  Vary: 'vary',
  Allow: 'allow',
  Authorization: 'authorization',
  WwwAuthenticate: 'www-authenticate',
  XApiKey: 'x-api-key',
  XCsrfToken: 'x-csrf-token',
  SecFetchSite: 'sec-fetch-site',
  Connection: 'connection',
  ContentLength: 'content-length',
  ContentType: 'content-type',
  Cookie: 'cookie',
  Date: 'date',
  ETag: 'etag',
  LastModified: 'last-modified',
  IfNoneMatch: 'if-none-match',
  IfModifiedSince: 'if-modified-since',
  Expect: 'expect',
  Host: 'host',
  RetryAfter: 'retry-after',
  RateLimitLimit: 'ratelimit-limit',
  RateLimitRemaining: 'ratelimit-remaining',
  RateLimitReset: 'ratelimit-reset',
  XForwardedFor: 'x-forwarded-for',
  ServerTiming: 'server-timing',
  SetCookie: 'set-cookie',
  TransferEncoding: 'transfer-encoding',
  XRequestId: 'x-request-id',
  Traceparent: 'traceparent',
  StrictTransportSecurity: 'strict-transport-security',
  ContentSecurityPolicy: 'content-security-policy',
  XContentTypeOptions: 'x-content-type-options',
  XFrameOptions: 'x-frame-options',
  ReferrerPolicy: 'referrer-policy',
  CrossOriginOpenerPolicy: 'cross-origin-opener-policy',
  Origin: 'origin',
  AccessControlRequestMethod: 'access-control-request-method',
  AccessControlRequestHeaders: 'access-control-request-headers',
  AccessControlAllowOrigin: 'access-control-allow-origin',
  AccessControlAllowMethods: 'access-control-allow-methods',
  AccessControlAllowHeaders: 'access-control-allow-headers',
  AccessControlExposeHeaders: 'access-control-expose-headers',
  AccessControlAllowCredentials: 'access-control-allow-credentials',
  AccessControlMaxAge: 'access-control-max-age'
} as const

export type HttpHeader = (typeof HttpHeader)[keyof typeof HttpHeader]

/** Protocol tokens that appear as header values. */
export const HeaderValue = {
  Chunked: 'chunked',
  Close: 'close',
  KeepAlive: 'keep-alive',
  Continue100: '100-continue',
  CrossSite: 'cross-site',
  SameOrigin: 'same-origin'
} as const

export type HeaderValue = (typeof HeaderValue)[keyof typeof HeaderValue]

/** What a reply header holds: one value, a number, or a list that is sent as one header line per value. */
export type ResponseHeaderValue = string | number | readonly string[]
