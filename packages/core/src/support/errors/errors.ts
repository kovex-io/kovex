import type { JsonValue } from '../logging/log-format.ts'

export interface HttpErrorOptions {
  /** Client-safe detail; defaults to the error message. */
  detail?: string
  headers?: Record<string, string>
  /** A stable, machine-readable name for this failure (for example `EMAIL_TAKEN`); defaults to the status's code. */
  code?: string
  /** Client-safe structured data about the failure. */
  details?: JsonValue
  /** The error that caused this one; kept for logs and tests, never sent to the client. */
  cause?: Error
}

/** Narrows a caught value to an Error; any other value keeps its text, so the cause is never lost. */
export function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

/** Throw from a handler to produce a specific HTTP status. */
export class HttpError extends Error {
  readonly status: number
  readonly detail: string | undefined
  readonly headers: Record<string, string> | undefined
  readonly code: string | undefined
  readonly details: JsonValue | undefined

  constructor(status: number, message: string, opts: HttpErrorOptions = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause })
    this.name = 'HttpError'
    this.status = status
    this.detail = opts.detail ?? message
    this.headers = opts.headers
    this.code = opts.code
    this.details = opts.details
  }
}
