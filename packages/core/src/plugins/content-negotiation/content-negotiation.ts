import { Capability } from '../../app/capabilities.ts'
import type { KovexBuilder } from '../../app/builder.ts'
import type { Plugin } from '../../app/plugin.ts'
import type { Interceptor } from '../../app/request/pipeline.ts'
import type { Ctx } from '../../context/ctx.ts'
import { HEADER_LIST_SEPARATOR } from '../../http/protocol.ts'
import { Encoding } from '../../support/text/encoding.ts'
import { HttpError, toError } from '../../support/errors/errors.ts'
import { ErrorCode } from '../../support/errors/error-code.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { MediaType } from '../../support/http/media-type.ts'
import { parseJsonSafely } from '../../support/schema/safe-json.ts'
import { MediaRangeSyntax, mediaTypeOf, parseMediaRanges, type MediaRange } from '../../support/http/media-range.ts'
import { HttpStatus, reasonPhrase } from '../../support/http/status.ts'
import { Phase } from '../../app/request/pipeline.ts'
import { BODY_KEY, RESPONSE_KEY } from '../../routing/spec.ts'

/** Parses request bodies of one media type. */
export interface BodyCodec {
  /** The media type this codec parses, without parameters (`application/json`). */
  contentType: string
  /** `contentType` is the request's full Content-Type value, parameters included. */
  parse(body: Buffer, contentType: string): unknown
  /** True when every leaf value of the parsed body is text, so Validation converts it like a query string. */
  readonly textValues?: boolean
}

/** Whether a route that declares a response schema answers 406 to an `Accept` header that excludes JSON. */
export const AcceptMode = {
  Enforce: 'enforce',
  Ignore: 'ignore'
} as const

export interface ContentNegotiationConfig {
  /** The body parsers, by media type. Default: JSON only. */
  codecs?: BodyCodec[]
  /** Default `enforce`. */
  accept?: (typeof AcceptMode)[keyof typeof AcceptMode]
}

const PLUGIN_NAME = 'content-negotiation'
/** Parses `application/json` bodies, refusing prototype-polluting keys and excessive nesting. */
export const jsonCodec: BodyCodec = {
  contentType: MediaType.Json,
  parse: (body) => parseJsonSafely(body.toString(Encoding.Utf8))
}

// A missing or blank Accept header accepts everything, so only a non-blank one has ranges to check.
const hasRanges = (acceptHeader: string | undefined): acceptHeader is string =>
  acceptHeader !== undefined && acceptHeader.trim() !== ''

// Checks already-parsed ranges, so one Accept header can be tested against several media types without re-parsing it.
function rangesAccept(ranges: readonly MediaRange[], mediaType: string): boolean {
  const [type, subtype] = mediaType.toLowerCase().split(MediaRangeSyntax.TypeSeparator)
  const exact = ranges.find((range) => range.type === type && range.subtype === subtype)
  const typeWildcard = ranges.find((range) => range.type === type && range.subtype === MediaRangeSyntax.Wildcard)
  const anything = ranges.find((range) => range.type === MediaRangeSyntax.Wildcard && range.subtype === MediaRangeSyntax.Wildcard)
  const mostSpecific = exact ?? typeWildcard ?? anything
  return mostSpecific !== undefined && mostSpecific.quality > 0
}

/** True when an `Accept` header admits `mediaType`; a missing or blank header admits everything. */
export function acceptsMediaType(acceptHeader: string | undefined, mediaType: string): boolean {
  return !hasRanges(acceptHeader) || rangesAccept(parseMediaRanges(acceptHeader), mediaType)
}

const clientAcceptsJson = (acceptHeader: string | undefined): boolean => {
  if (!hasRanges(acceptHeader)) return true
  const ranges = parseMediaRanges(acceptHeader)
  return rangesAccept(ranges, MediaType.Json) || rangesAccept(ranges, MediaType.ProblemJson)
}

const NegotiationMessage = {
  MalformedBody: 'Malformed request body',
  supported: (types: readonly string[]): string => `Supported media types: ${types.join(HEADER_LIST_SEPARATOR)}`
} as const

// The parser's own error is kept as `cause`: the client gets the generic 400, the logs get the reason.
export function parseBody(body: Buffer, codec: BodyCodec, contentType: string): unknown {
  try {
    return codec.parse(body, contentType)
  } catch (error: unknown) {
    throw new HttpError(HttpStatus.BadRequest, NegotiationMessage.MalformedBody, { code: ErrorCode.MalformedBody, cause: toError(error) })
  }
}

type Meta = Readonly<Record<string, unknown>>
const hasResponseSchema = (meta: Meta | undefined): boolean => meta?.[RESPONSE_KEY] !== undefined
const hasBodySchema = (meta: Meta | undefined): boolean => meta?.[BODY_KEY] !== undefined
const declaresResponse = (ctx: Ctx): boolean => hasResponseSchema(ctx.route?.meta)
const declaresBody = (ctx: Ctx): boolean => hasBodySchema(ctx.route?.meta)

// A route that declares a response schema promises a JSON contract, so an Accept that excludes JSON cannot be served.
function refusesAccept(ctx: Ctx, enforceAccept: boolean): boolean {
  return enforceAccept && declaresResponse(ctx) && !clientAcceptsJson(ctx.headers[HttpHeader.Accept])
}

function refuseWhereBodyDeclared(ctx: Ctx, codecs: ReadonlyMap<string, BodyCodec>): void {
  if (!declaresBody(ctx)) return
  throw new HttpError(HttpStatus.UnsupportedMediaType, reasonPhrase(HttpStatus.UnsupportedMediaType), {
    detail: NegotiationMessage.supported([...codecs.keys()])
  })
}

function negotiation(codecs: ReadonlyMap<string, BodyCodec>, enforceAccept: boolean): Interceptor {
  return async (ctx, next) => {
    if (ctx.route === undefined) return next()
    if (refusesAccept(ctx, enforceAccept)) throw new HttpError(HttpStatus.NotAcceptable, reasonPhrase(HttpStatus.NotAcceptable))
    if (ctx.rawBody.length === 0) return next()
    const contentType = ctx.headers[HttpHeader.ContentType]
    if (contentType === undefined) {
      refuseWhereBodyDeclared(ctx, codecs)
      return next()
    }
    const codec = codecs.get(mediaTypeOf(contentType))
    if (codec === undefined) {
      refuseWhereBodyDeclared(ctx, codecs)
      return next()
    }
    ctx.setParsed({ body: parseBody(ctx.rawBody, codec, contentType), bodyIsText: codec.textValues === true })
    return next()
  }
}

function declareRefusals(app: KovexBuilder, enforceAccept: boolean): void {
  app.declareError({ status: HttpStatus.BadRequest })
  if (enforceAccept) app.declareError({ status: HttpStatus.NotAcceptable, appliesTo: (route) => hasResponseSchema(route.meta) })
  app.declareError({ status: HttpStatus.UnsupportedMediaType, appliesTo: (route) => hasBodySchema(route.meta) })
}

/**
 * Parses request bodies by `Content-Type` into `ctx.body` (400 when malformed, 415 for an unknown type where a body
 * schema expects one) and answers 406 where a route's response schema cannot be sent as the client's `Accept` asks.
 */
export const ContentNegotiation: Plugin<ContentNegotiationConfig | void> = {
  name: PLUGIN_NAME,
  install(app, config) {
    const settings = config ?? {}
    const codecs = new Map((settings.codecs ?? [jsonCodec]).map((codec) => [codec.contentType.toLowerCase(), codec]))
    const enforceAccept = (settings.accept ?? AcceptMode.Enforce) === AcceptMode.Enforce
    app.provide(Capability.BodyParsing)
    declareRefusals(app, enforceAccept)
    app.intercept(Phase.Negotiation, negotiation(codecs, enforceAccept))
  }
}
