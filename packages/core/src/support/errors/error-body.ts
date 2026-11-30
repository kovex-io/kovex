import { Type, type Static, type TSchema } from 'typebox'
import type { Failure } from './failure.ts'
import { ContentType } from '../http/media-type.ts'
import { HttpStatus, reasonPhrase } from '../http/status.ts'

/** The one shape of every error reply of an application, and how a failure is written in it. */
export interface ErrorBody<S extends TSchema = TSchema> {
  readonly schema: S
  readonly format: (failure: Failure) => Static<S>
}

/** The error body in use, with the content type it is sent as. */
export interface ResolvedErrorBody extends ErrorBody {
  readonly contentType: string
}

const ABOUT_BLANK = 'about:blank'

/** The default error body: an RFC 9457 problem document with a stable `code`. */
export const ProblemSchema = Type.Object(
  {
    type: Type.String(),
    title: Type.String(),
    status: Type.Integer(),
    code: Type.String(),
    instance: Type.String(),
    detail: Type.Optional(Type.String()),
    details: Type.Optional(Type.Unknown()),
    stack: Type.Optional(Type.String())
  },
  { additionalProperties: false }
)
/** The default error body: an RFC 9457 problem document. */
export type Problem = Static<typeof ProblemSchema>

// The stack is present only in development (a failure has a cause only there) and only for a server error.
function stackOf(failure: Failure): string | undefined {
  return failure.status >= HttpStatus.InternalServerError ? failure.cause?.stack : undefined
}

export function formatProblem(failure: Failure): Problem {
  const stack = stackOf(failure)
  return {
    type: ABOUT_BLANK,
    title: reasonPhrase(failure.status),
    status: failure.status,
    code: failure.code,
    instance: failure.instance,
    detail: failure.message,
    ...(failure.details !== undefined && { details: failure.details }),
    ...(stack !== undefined && { stack })
  }
}

const PROBLEM_BODY: ResolvedErrorBody = { schema: ProblemSchema, format: formatProblem, contentType: ContentType.ProblemJson }

export function resolveErrorBody(custom: ErrorBody | undefined): ResolvedErrorBody {
  return custom === undefined ? PROBLEM_BODY : { schema: custom.schema, format: custom.format, contentType: ContentType.Json }
}
