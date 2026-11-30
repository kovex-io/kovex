import { HttpHeader } from '../support/http/http-header.ts'
import { ILLEGAL_HEADER_VALUE_CHARACTER } from './protocol.ts'
import type { ResponseHeaders } from './transport.ts'

export type ErrorSink = ((err: unknown) => void) | undefined

/** Reports a cause to the sink. The fallback response must still go out, so a sink that throws is not allowed to stop it. */
export function reportTo(sink: ErrorSink, cause: unknown): void {
  try {
    sink?.(cause)
  } catch {
    // the sink is the last place an error can go; its own failure has no further reporter
  }
}

/** The request id of a reply that could not be sent, when the id itself can be. */
export function requestIdOf(headers: ResponseHeaders | undefined): string | undefined {
  const id = headers?.[HttpHeader.XRequestId]
  return typeof id === 'string' && !ILLEGAL_HEADER_VALUE_CHARACTER.test(id) ? id : undefined
}

/** The headers of a fallback response: the given ones, plus the request id when there is one. */
export function withRequestId(headers: ResponseHeaders, requestId: string | undefined): ResponseHeaders {
  return requestId === undefined ? headers : { ...headers, [HttpHeader.XRequestId]: requestId }
}
