import { Readable } from 'node:stream'
import type { RawRequest } from '../http/transport.ts'
import type { Logger } from '../support/logging/logger.ts'
import type { Params } from '../routing/router.ts'
import { HttpStatus } from '../support/http/status.ts'
import { canonicalPath, pathOf, queryOf } from '../routing/path.ts'
import { resolveRequestId } from './request-id.ts'
import { parseQuery } from './query.ts'
import { copyReply, defaultReplyConverters, jsonReplyConverters, Reply, type ReplyConverter } from './reply.ts'
import { lowerCaseHeaders } from '../http/response-headers.ts'
import type { BodyOf, MatchedRoute, ParamsOf, QueryOf, ReplyArgsOf, ReplyHeaders, ReplyStatusOf, ReturnOf, RouteSpec } from '../routing/spec.ts'
import { HttpHeader } from '../support/http/http-header.ts'
import { ContentType } from '../support/http/media-type.ts'
import { TraceLogField, TraceStateKey, type TraceContext } from '../support/http/trace-context.ts'
import { NullResponseGuard, type ResponseGuard } from './response-guard.ts'
import { defaultErrorReplies, type ErrorReplies } from './error-replies.ts'
import type { HttpError } from '../support/errors/errors.ts'

/** The status and content type of a streamed reply. Default: 200 and `application/octet-stream`. */
export interface StreamOptions {
  status?: number
  contentType?: string
}

/** What a Ctx uses to build replies. */
export interface CtxTools {
  converters: readonly ReplyConverter[]
  guard: ResponseGuard
  errors: ErrorReplies
}

/** The tools of a Ctx built without an app: the built-in converters, no response guard, the problem body. */
export const defaultCtxTools: CtxTools = { converters: defaultReplyConverters, guard: NullResponseGuard, errors: defaultErrorReplies }

/** A route handler. May return a Reply or any value `toReply` can convert. */
export type Handler = (ctx: Ctx) => unknown | Promise<unknown>

/** What a handler registered with a spec may return: the body its spec declares for a plain return, or a Reply. */
export type HandlerResult<S extends RouteSpec> = ReturnOf<S> | Reply

/** A route handler whose ctx and return are typed from its spec. */
export type TypedHandler<S extends RouteSpec> = (ctx: Ctx<S>) => HandlerResult<S> | Promise<HandlerResult<S>>

const nullObject = <V>(): Record<string, V> => Object.create(null)

/** Per-request context handed to handlers and interceptors. */
export class Ctx<S extends RouteSpec = RouteSpec> {
  readonly method: string
  readonly path: string
  readonly rawQuery: string
  readonly headers: Record<string, string>
  params: ParamsOf<S>
  readonly rawBody: Buffer
  body: BodyOf<S>
  readonly ip: string | undefined
  readonly id: string
  readonly state: Record<string, unknown> = nullObject()
  readonly raw: RawRequest
  /** The route that will handle this request (undefined for 404/405). */
  readonly route: MatchedRoute | undefined
  readonly #tools: CtxTools
  readonly #root: Logger
  #requestLog: Logger | undefined
  #trace: TraceContext | undefined
  #query: unknown
  #bodyIsText = false
  #owned: Reply | undefined

  constructor(
    raw: RawRequest, params: Params, log: Logger,
    route?: MatchedRoute,
    tools: CtxTools = defaultCtxTools
  ) {
    this.#tools = tools
    this.#root = log
    this.raw = raw
    this.route = route
    this.method = raw.method
    this.path = canonicalPath(pathOf(raw.target))
    this.rawQuery = queryOf(raw.target)
    this.headers = raw.headers
    this.params = params as ParamsOf<S>
    this.rawBody = raw.body
    this.body = undefined as BodyOf<S>
    this.ip = raw.remoteAddress
    this.id = resolveRequestId(raw.headers[HttpHeader.XRequestId])
  }

  /** Logs with this request's id. Created on first use: most requests never log, so most never pay for it. */
  get log(): Logger {
    return (this.#requestLog ??= this.#root.child(this.#logBindings()))
  }

  #logBindings(): Record<string, unknown> {
    return this.#trace === undefined ? { id: this.id } : { id: this.id, [TraceLogField]: this.#trace.traceId }
  }

  /** For plugins: record the request's trace context. It also goes on `state`, and later log lines carry its id. */
  setTrace(trace: TraceContext): void {
    this.#trace = trace
    this.state[TraceStateKey] = trace
    this.#requestLog = undefined
  }

  get query(): QueryOf<S> {
    return (this.#query ??= parseQuery(this.rawQuery)) as QueryOf<S>
  }

  /** True when the body was parsed from text, so every leaf value is a string until Validation converts it. */
  get bodyIsText(): boolean {
    return this.#bodyIsText
  }

  /** For plugins: store the checked and coerced parts of the request. Absent parts stay as they are. */
  setParsed(parts: { params?: unknown; query?: unknown; body?: unknown; bodyIsText?: boolean }): void {
    if (parts.bodyIsText !== undefined) this.#bodyIsText = parts.bodyIsText
    if (parts.params !== undefined) this.params = parts.params as ParamsOf<S>
    if (parts.query !== undefined) this.#query = parts.query
    if (parts.body !== undefined) this.body = parts.body as BodyOf<S>
  }

  /** A reply with one of the statuses the route declares and the body it declares for that status. */
  reply<K extends ReplyStatusOf<S>>(status: K, ...rest: ReplyArgsOf<S, K>): Reply
  reply(status: number, body?: unknown, headers?: ReplyHeaders): Reply {
    return this.#reply(status, this.#tools.converters, body, headers)
  }

  #reply(status: number, converters: readonly ReplyConverter[], body?: unknown, headers?: ReplyHeaders): Reply {
    const r = this.#tools.guard.replied(this.route, status, body, converters)
    if (headers) r.headers = { ...r.headers, ...lowerCaseHeaders(headers) }
    return this.claim(r)
  }

  /** @internal For the pipeline: records a Reply built in this request as this request's own, and returns it. */
  claim(reply: Reply): Reply {
    this.#owned = reply
    return reply
  }

  /** @internal For the pipeline: the Reply this request may change. One it did not build, such as a shared constant, is copied. */
  adopt(reply: Reply): Reply {
    return reply === this.#owned ? reply : this.claim(copyReply(reply))
  }

  /** For plugins: the reply this error produces, shaped by the app's error body. It is not logged. */
  fail(err: HttpError): Reply {
    return this.claim(this.#tools.errors.reply(err, this))
  }

  json(body: unknown, status: number = HttpStatus.OK): Reply {
    return this.#reply(status, jsonReplyConverters, body === undefined ? null : body)
  }

  /** A reply whose body is sent as it is produced, without a Content-Length. Node transport only. */
  stream(source: Readable | AsyncIterable<Uint8Array>, options: StreamOptions = {}): Reply {
    const body = source instanceof Readable ? source : Readable.from(source, { objectMode: false })
    const headers = { [HttpHeader.ContentType]: options.contentType ?? ContentType.OctetStream }
    return this.claim(new Reply(options.status ?? HttpStatus.OK, headers, body))
  }
}
