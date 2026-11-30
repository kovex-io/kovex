import { STATUS_TEXT } from '../http/status.ts'

/** The codes the framework and its plugins put on a failure. An application adds its own on error entries and HttpError. */
export const ErrorCode = {
  ValidationFailed: 'VALIDATION_FAILED',
  MalformedBody: 'MALFORMED_BODY',
  Unauthorized: 'UNAUTHORIZED',
  CsrfRejected: 'CSRF_REJECTED',
  RateLimited: 'RATE_LIMITED',
  Overloaded: 'OVERLOADED',
  UploadsBusy: 'UPLOADS_BUSY',
  NotFound: 'NOT_FOUND',
  MethodNotAllowed: 'METHOD_NOT_ALLOWED',
  NotAcceptable: 'NOT_ACCEPTABLE',
  UnsupportedMediaType: 'UNSUPPORTED_MEDIA_TYPE',
  InternalError: 'INTERNAL_SERVER_ERROR',
  ResponseContractViolated: 'RESPONSE_CONTRACT_VIOLATED'
} as const
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode]

const UNNAMED_STATUS_CODE = 'ERROR'
const APOSTROPHES = /'/g
const WORD_GAPS = /[^A-Za-z0-9]+/g
const WORD_JOINER = '_'

/** The default code of a status: its reason phrase in upper snake case (409 gives `CONFLICT`). */
export function codeForStatus(status: number): string {
  const phrase = STATUS_TEXT[status]
  if (phrase === undefined) return UNNAMED_STATUS_CODE
  return phrase.replace(APOSTROPHES, '').replace(WORD_GAPS, WORD_JOINER).toUpperCase()
}
