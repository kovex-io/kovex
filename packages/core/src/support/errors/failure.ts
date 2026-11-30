import type { ErrorEntry } from './error-entry.ts'
import { codeForStatus } from './error-code.ts'
import { HttpError, toError } from './errors.ts'
import type { JsonValue } from '../logging/log-format.ts'
import { HttpStatus, isErrorStatus, reasonPhrase } from '../http/status.ts'

/** What went wrong, before the application's error body gives it a shape. */
export interface Failure {
  readonly status: number
  readonly code: string
  /** Safe to send: in production a 5xx never carries the exception's own message. */
  readonly message: string
  readonly details?: JsonValue
  /** The request path. */
  readonly instance: string
  /** The thrown value, in development only. */
  readonly cause?: Error
  /** Headers the reply carries (for example `Retry-After`); not part of the body. */
  readonly headers?: Readonly<Record<string, string>>
}

export interface FailureOptions {
  readonly dev: boolean
  readonly instance: string
}

function statusOf(err: unknown, entry: ErrorEntry | undefined): number {
  if (entry !== undefined) return entry.status
  if (err instanceof HttpError && isErrorStatus(err.status)) return err.status
  return HttpStatus.InternalServerError
}

function ownMessage(err: unknown): string | undefined {
  if (err instanceof HttpError) return err.detail
  return err instanceof Error ? err.message : undefined
}

function messageOf(err: unknown, entry: ErrorEntry | undefined, status: number, dev: boolean): string {
  if (entry?.message !== undefined) return entry.message
  if (dev) return toError(err).message
  const own = status < HttpStatus.InternalServerError ? ownMessage(err) : undefined
  return own ?? reasonPhrase(status)
}

export function failureFrom(err: unknown, entry: ErrorEntry | undefined, opts: FailureOptions): Failure {
  const status = statusOf(err, entry)
  const known = err instanceof HttpError ? err : undefined
  return {
    status,
    code: entry?.code ?? known?.code ?? codeForStatus(status),
    message: messageOf(err, entry, status, opts.dev),
    ...(known?.details !== undefined && { details: known.details }),
    instance: opts.instance,
    ...(opts.dev && { cause: toError(err) }),
    ...(known?.headers !== undefined && { headers: known.headers })
  }
}
