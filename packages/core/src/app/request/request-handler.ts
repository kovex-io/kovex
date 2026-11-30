import { Ctx, type CtxTools, type Handler } from '../../context/ctx.ts'
import { defaultReplyConverters, Reply, type ReplyConverter } from '../../context/reply.ts'
import type { RawHandler, RawRequest, Responder } from '../../http/transport.ts'
import type { RouteTable } from '../../routing/route-table.ts'
import type { RouteMatch } from '../../routing/router.ts'
import type { RouteMeta } from '../../routing/spec.ts'
import { HttpError } from '../../support/errors/errors.ts'
import type { Logger } from '../../support/logging/logger.ts'
import { HttpStatus, reasonPhrase } from '../../support/http/status.ts'
import { composeRunner, type InterceptorEntry, type Runner, type Terminal } from './pipeline.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { RouteOutcome } from '../../routing/route-outcome.ts'
import { LogEvent } from '../../support/logging/log-event.ts'
import type { AccessLog } from './access-log.ts'
import { pathOf } from '../../routing/path.ts'
import { HEADER_LIST_SEPARATOR } from '../../http/protocol.ts'
import { NullResponseGuard, type ResponseGuard } from '../../context/response-guard.ts'
import { createErrorReplies, NullErrorReplyCheck, type ErrorReplies, type ErrorReplyCheck } from '../../context/error-replies.ts'
import { resolveErrorBody, type ResolvedErrorBody } from '../../support/errors/error-body.ts'
import type { ErrorEntry } from '../../support/errors/error-entry.ts'
import { isThenable, type MaybePromise } from '../../support/text/thenable.ts'

/** What is stored in the route table for each registered route. */
export interface RouteEntry {
  handler: Handler
  /** The method the route was registered with; a HEAD that reaches a GET route still names GET here. */
  method: string
  pattern: string
  meta: RouteMeta
}

export interface RequestHandlerDeps {
  routes: RouteTable<RouteEntry>
  interceptors: readonly InterceptorEntry[]
  log: Logger
  /** Expose error messages and causes to the error body, and log an error that is answered without a body. */
  dev: boolean
  /** The shape of every error reply. Default: the problem document. */
  errorBody?: ResolvedErrorBody
  /** The app's error entries, tried after a route's own. Default: none. */
  appEntries?: readonly ErrorEntry[]
  /** Holds error replies to the declared statuses and the error schema. Default: nothing is checked. */
  errorCheck?: ErrorReplyCheck
  converters?: readonly ReplyConverter[]
  accessLog: AccessLog
  /** Holds replies to the routes' declared responses. Default: none. */
  responseGuard?: ResponseGuard
}

const EMPTY_PARAMS: Record<string, string> = Object.freeze(Object.create(null))

// Server errors are logged with their cause. An error answered without a body (a browser gets its own error page)
// would leave a developer with nothing to read, so in development it goes to the console.
function loggedErrorReply(err: unknown, ctx: Ctx, errors: ErrorReplies, dev: boolean): Reply {
  const reply = ctx.claim(errors.reply(err, ctx))
  if (reply.status >= HttpStatus.InternalServerError) ctx.log.error(LogEvent.UnhandledError, { err })
  if (dev && reply.body === null) ctx.log.warn(LogEvent.HandlerFailed, { err })
  return reply
}

// A returned value is held to the route's contract like a ctx.reply body: before it is serialised. Only a handler that
// returns a thenable is waited for.
function foundReply(entry: RouteEntry, ctx: Ctx, tools: CtxTools): MaybePromise<Reply> {
  const result = entry.handler(ctx)
  const held = (value: unknown): Reply => {
    const reply = tools.guard.returned(ctx.route, value, tools.converters)
    return reply === value ? ctx.adopt(reply) : ctx.claim(reply)
  }
  return isThenable(result) ? Promise.resolve(result).then(held) : held(result)
}

function routingError(match: Exclude<RouteMatch<RouteEntry>, { kind: typeof RouteOutcome.Found }>): HttpError {
  if (match.kind === RouteOutcome.NotFound) return new HttpError(HttpStatus.NotFound, reasonPhrase(HttpStatus.NotFound))
  const headers = { [HttpHeader.Allow]: match.allow.join(HEADER_LIST_SEPARATOR) }
  return new HttpError(HttpStatus.MethodNotAllowed, reasonPhrase(HttpStatus.MethodNotAllowed), { headers })
}

/** Turns one raw request into one response: route, run the pipeline, convert errors, log. */
export class RequestHandler {
  readonly handle: RawHandler
  readonly #routes: RouteTable<RouteEntry>
  readonly #log: Logger
  readonly #accessLog: AccessLog
  readonly #tools: CtxTools
  readonly #problem: (err: unknown, ctx: Ctx) => Reply
  readonly #runner: Runner

  constructor(deps: RequestHandlerDeps) {
    this.#routes = deps.routes
    this.#log = deps.log
    this.#accessLog = deps.accessLog
    const errors = createErrorReplies({ dev: deps.dev, body: deps.errorBody ?? resolveErrorBody(undefined), appEntries: deps.appEntries ?? [], check: deps.errorCheck ?? NullErrorReplyCheck })
    this.#tools = { converters: deps.converters ?? defaultReplyConverters, guard: deps.responseGuard ?? NullResponseGuard, errors }
    this.#problem = (err, ctx) => loggedErrorReply(err, ctx, errors, deps.dev)
    this.#runner = composeRunner(deps.interceptors, this.#problem)
    this.handle = (raw, res) => this.#handle(raw, res)
  }

  #handle(raw: RawRequest, res: Responder): MaybePromise<void> {
    const startedAt = this.#accessLog.start()
    const match = this.#routes.find(raw.method, pathOf(raw.target))
    const ctx = this.#contextFor(raw, match)
    const reply = this.#replyFor(ctx, match)
    if (!isThenable(reply)) return this.#send(reply, ctx, res, startedAt)
    return reply.then(
      (ready) => this.#send(ready, ctx, res, startedAt),
      (err: unknown) => this.#send(this.#problem(err, ctx), ctx, res, startedAt)
    )
  }

  #replyFor(ctx: Ctx, match: RouteMatch<RouteEntry>): MaybePromise<Reply> {
    try {
      return this.#runner(ctx, this.#terminalFor(match))
    } catch (err) {
      return this.#problem(err, ctx)
    }
  }

  #send(reply: Reply, ctx: Ctx, res: Responder, startedAt: number): void {
    reply.headers[HttpHeader.XRequestId] = ctx.id
    const status = res.send(reply.status, reply.headers, reply.body)
    this.#accessLog.finish(ctx, status, startedAt)
  }

  #contextFor(raw: RawRequest, match: RouteMatch<RouteEntry>): Ctx {
    if (match.kind !== RouteOutcome.Found) return new Ctx(raw, EMPTY_PARAMS, this.#log, undefined, this.#tools)
    const { method, pattern, meta } = match.value
    return new Ctx(raw, match.params, this.#log, { method, pattern, meta }, this.#tools)
  }

  #terminalFor(match: RouteMatch<RouteEntry>): Terminal {
    return (ctx) => {
      if (match.kind !== RouteOutcome.Found) throw routingError(match)
      return foundReply(match.value, ctx, this.#tools)
    }
  }
}
