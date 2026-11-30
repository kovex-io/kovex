import type { Plugin } from '../../app/plugin.ts'
import type { Ctx } from '../../context/ctx.ts'
import { Reply } from '../../context/reply.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import type { ResponseHeaders } from '../../http/transport.ts'
import { HttpMethod } from '../../support/http/http-method.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { appendVaryToken, varyValueOf } from '../../support/http/header-list.ts'
import { Phase } from '../../app/request/pipeline.ts'

export type CorsOrigin = string | readonly string[] | ((origin: string) => boolean)

export interface CorsConfig {
  /** `'*'` allows any origin, a string or list allows exact matches, a function decides per origin. */
  origin: CorsOrigin
  /** The methods a preflight allows. Default: GET, HEAD, POST, PUT, PATCH and DELETE. */
  methods?: readonly string[]
  /** When omitted, a preflight's requested headers are allowed as asked. */
  allowedHeaders?: readonly string[]
  /** Response headers a browser lets the page read. */
  exposedHeaders?: readonly string[]
  /** Allow cookies and credentials; refused with origin `'*'`. */
  credentials?: boolean
  /** How long a browser may cache a preflight answer. */
  maxAgeSeconds?: number
}

/** Thrown by `install` when the configuration is one browsers reject. */
export class CorsConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CorsConfigError'
  }
}

const PLUGIN_NAME = 'cors'
const VaryOrigin = 'Origin'
const WILDCARD = '*'
const LIST_SEPARATOR = ', '
const VaryRequestHeaders = 'Access-Control-Request-Headers'
const CredentialsAllowed = 'true'
const DefaultMethods: readonly string[] = [
  HttpMethod.GET, HttpMethod.HEAD, HttpMethod.POST, HttpMethod.PUT, HttpMethod.PATCH, HttpMethod.DELETE
]
const WildcardCredentialsMessage = "Cors: credentials cannot be combined with origin '*'"

type OriginMatcher = (origin: string) => boolean

function originMatcher(origin: CorsOrigin): OriginMatcher {
  if (typeof origin === 'function') return origin
  if (typeof origin === 'string') return origin === WILDCARD ? () => true : (candidate) => candidate === origin
  const allowed = new Set(origin)
  return (candidate) => allowed.has(candidate)
}

function isWildcard(config: CorsConfig): boolean {
  return config.origin === WILDCARD
}

function appendVary(headers: ResponseHeaders, ...names: readonly string[]): void {
  headers[HttpHeader.Vary] = names.reduce(appendVaryToken, varyValueOf(headers))
}

function originHeaders(config: CorsConfig, origin: string): Record<string, string> {
  const headers: Record<string, string> = { [HttpHeader.AccessControlAllowOrigin]: isWildcard(config) ? WILDCARD : origin }
  if (config.credentials) headers[HttpHeader.AccessControlAllowCredentials] = CredentialsAllowed
  if (config.exposedHeaders) headers[HttpHeader.AccessControlExposeHeaders] = config.exposedHeaders.join(LIST_SEPARATOR)
  return headers
}

function preflightHeaders(config: CorsConfig, ctx: Ctx, origin: string): Record<string, string> {
  const headers = originHeaders(config, origin)
  headers[HttpHeader.AccessControlAllowMethods] = (config.methods ?? DefaultMethods).join(LIST_SEPARATOR)
  const allowed = config.allowedHeaders?.join(LIST_SEPARATOR) ?? ctx.headers[HttpHeader.AccessControlRequestHeaders]
  if (allowed) headers[HttpHeader.AccessControlAllowHeaders] = allowed
  if (config.maxAgeSeconds !== undefined) headers[HttpHeader.AccessControlMaxAge] = String(config.maxAgeSeconds)
  return headers
}

function isPreflight(ctx: Ctx): boolean {
  return ctx.method === HttpMethod.OPTIONS && ctx.headers[HttpHeader.AccessControlRequestMethod] !== undefined
}

function withCors(reply: Reply, headers: Record<string, string>, varyNames: readonly string[]): Reply {
  Object.assign(reply.headers, headers)
  if (varyNames.length > 0) appendVary(reply.headers, ...varyNames)
  return reply
}

function preflightReply(config: CorsConfig, ctx: Ctx, origin: string, varyNames: readonly string[]): Reply {
  const reflects = config.allowedHeaders === undefined
  const names = reflects ? [...varyNames, VaryRequestHeaders] : varyNames
  return withCors(new Reply(HttpStatus.NoContent, {}, null), preflightHeaders(config, ctx, origin), names)
}

/** Answers CORS preflights and adds the CORS headers to replies for an allowed `Origin`. */
export const Cors: Plugin<CorsConfig> = {
  name: PLUGIN_NAME,
  install(app, config) {
    if (config.credentials && isWildcard(config)) throw new CorsConfigError(WildcardCredentialsMessage)
    const matches = originMatcher(config.origin)
    const varyNames = isWildcard(config) ? [] : [VaryOrigin]
    app.intercept(Phase.Setup, async (ctx, next) => {
      const origin = ctx.headers[HttpHeader.Origin]
      if (origin === undefined || !matches(origin)) return withCors(await next(), {}, varyNames)
      if (isPreflight(ctx)) return preflightReply(config, ctx, origin, varyNames)
      return withCors(await next(), originHeaders(config, origin), varyNames)
    })
  }
}
