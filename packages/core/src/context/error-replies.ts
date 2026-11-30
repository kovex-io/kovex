import type { MatchedRoute } from '../routing/spec.ts'
import { contractViolation } from '../support/errors/contract-violation.ts'
import type { ResolvedErrorBody } from '../support/errors/error-body.ts'
import { resolveErrorBody } from '../support/errors/error-body.ts'
import { ErrorCode } from '../support/errors/error-code.ts'
import { errorEntriesOf, matchErrorEntry, type ErrorEntry } from '../support/errors/error-entry.ts'
import { failureFrom, type Failure } from '../support/errors/failure.ts'
import { HttpHeader } from '../support/http/http-header.ts'
import { LogEvent } from '../support/logging/log-event.ts'
import { prefersMediaType } from '../support/http/media-range.ts'
import { MediaType } from '../support/http/media-type.ts'
import { HttpStatus } from '../support/http/status.ts'
import type { Ctx } from './ctx.ts'
import { Reply } from './reply.ts'

/** Turns anything thrown, or refused by a plugin, into the reply the application's error body describes. */
export interface ErrorReplies {
  reply(err: unknown, ctx: Ctx): Reply
}

export interface ErrorRepliesOptions {
  /** Keep the thrown value's message and cause on the failure. */
  dev: boolean
  body: ResolvedErrorBody
  appEntries: readonly ErrorEntry[]
  /** Holds error replies to what the application declares. Default: nothing is checked. */
  check?: ErrorReplyCheck
}

export interface ErrorReplyCheck {
  /** False when the route has a contract that does not list this status. */
  allowsStatus(route: MatchedRoute | undefined, status: number): boolean
  /** The paths at which a formatted error body breaks the error schema; empty when it fits. */
  bodyViolations(body: unknown): readonly string[]
}

const NO_VIOLATIONS: readonly string[] = []

export const NullErrorReplyCheck: ErrorReplyCheck = {
  allowsStatus: () => true,
  bodyViolations: () => NO_VIOLATIONS
}

const JSON_REPRESENTATIONS: readonly string[] = [MediaType.Json, MediaType.ProblemJson]
const NOT_JSON = 'the error body format returned a value that has no JSON form'

// The reply depends on Accept, so every error reply says so for shared caches.
const VARY_ACCEPT: Readonly<Record<string, string>> = { [HttpHeader.Vary]: HttpHeader.Accept }

// A browser gets the status with an empty body, so it shows its own error page.
const wantsHtml = (ctx: Ctx): boolean => prefersMediaType(ctx.headers[HttpHeader.Accept], MediaType.Html, JSON_REPRESENTATIONS)

function headersOf(failure: Failure): Record<string, string> {
  const own = Object.entries(failure.headers ?? {}).filter(([name]) => name.toLowerCase() !== HttpHeader.ContentType)
  return { ...Object.fromEntries(own), ...VARY_ACCEPT }
}

function serialise(formatted: unknown): string {
  const text: unknown = JSON.stringify(formatted)
  if (typeof text !== 'string') throw new TypeError(NOT_JSON)
  return text
}

// There is no shape left to answer in, so the client gets a bare 500; the log has the reason.
const bareServerError = (): Reply => new Reply(HttpStatus.InternalServerError, { ...VARY_ACCEPT }, null)

const isViolation = (failure: Failure): boolean => failure.code === ErrorCode.ResponseContractViolated

const routeLabel = (ctx: Ctx): string =>
  ctx.route === undefined ? `${ctx.method} ${ctx.path}` : `${ctx.route.method} ${ctx.route.pattern}`

class ContractErrorReplies implements ErrorReplies {
  readonly #options: Required<ErrorRepliesOptions>

  constructor(options: ErrorRepliesOptions) {
    this.#options = { check: NullErrorReplyCheck, ...options }
  }

  reply(err: unknown, ctx: Ctx): Reply {
    const entry = matchErrorEntry(err, errorEntriesOf(ctx.route?.meta), this.#options.appEntries)
    const failure = this.#declared(this.#failure(err, entry, ctx), ctx)
    if (wantsHtml(ctx)) return new Reply(failure.status, headersOf(failure), null)
    try {
      return this.#json(failure, ctx)
    } catch (cause: unknown) {
      ctx.log.error(LogEvent.ErrorFormatFailed, { err: cause })
      return bareServerError()
    }
  }

  #failure(err: unknown, entry: ErrorEntry | undefined, ctx: Ctx): Failure {
    return failureFrom(err, entry, { dev: this.#options.dev, instance: ctx.path })
  }

  // A status the route does not declare never reaches the client: neither do the headers that came with it.
  #declared(failure: Failure, ctx: Ctx): Failure {
    if (this.#options.check.allowsStatus(ctx.route, failure.status)) return failure
    return this.#violation(ctx, failure.status, NO_VIOLATIONS)
  }

  // Only the failing paths are logged: the body may hold data that must not reach a log.
  #violation(ctx: Ctx, status: number, paths: readonly string[]): Failure {
    ctx.log.error(LogEvent.ResponseInvalid, { route: routeLabel(ctx), status, paths })
    return this.#failure(contractViolation(), undefined, ctx)
  }

  #json(failure: Failure, ctx: Ctx): Reply {
    const { body, check } = this.#options
    const formatted: unknown = body.format(failure)
    const paths = check.bodyViolations(formatted)
    if (paths.length === 0) {
      return new Reply(failure.status, { ...headersOf(failure), [HttpHeader.ContentType]: body.contentType }, serialise(formatted))
    }
    const violation = this.#violation(ctx, failure.status, paths)
    // When the violation itself cannot be written in the application's shape, no shape is left.
    return isViolation(failure) ? bareServerError() : this.#json(violation, ctx)
  }
}

export function createErrorReplies(options: ErrorRepliesOptions): ErrorReplies {
  return new ContractErrorReplies(options)
}

/** What a Ctx built without an app uses: production, the default problem body, no entries. */
export const defaultErrorReplies: ErrorReplies = createErrorReplies({ dev: false, body: resolveErrorBody(undefined), appEntries: [] })
