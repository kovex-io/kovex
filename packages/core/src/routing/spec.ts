import type { Static, TSchema } from 'typebox'
import type { Params } from './router.ts'
import type { ErrorEntry } from '../support/errors/error-entry.ts'
import type { UrlencodedFields } from '../support/http/urlencoded.ts'

/** Free-form metadata stored with a route (spec fields, operationId, controller name). */
export type RouteMeta = Record<string, unknown>

/** Query string values by key; repeated keys become arrays. */
export type QueryParams = UrlencodedFields

/** The parts of a request a route spec can declare a schema for. */
export const RequestPart = {
  Params: 'params',
  Query: 'query',
  Body: 'body'
} as const

export type RequestPart = (typeof RequestPart)[keyof typeof RequestPart]

/** Every request part, in the order Validation checks them. */
export const REQUEST_PARTS: readonly RequestPart[] = Object.values(RequestPart)

/** The `meta` key under which a route spec declares its responses. */
export const RESPONSE_KEY = 'response'

/** The `meta` key under which a route spec declares its body schema. */
export const BODY_KEY = 'body'

/** The `meta` key under which a route spec declares its own body limit. */
export const BODY_LIMIT_KEY = 'bodyLimit'

/** The marker a `response` map uses for a status that is sent without a body. */
export interface EmptyBody {
  readonly kovexEmpty: true
}

/** Declares a status that is sent without a body: `response: { 204: Empty }`. */
export const Empty: EmptyBody = Object.freeze({ kovexEmpty: true })

export type ResponseBody = TSchema | EmptyBody

/** What a route answers with, by status. */
export type ResponseMap = Readonly<Record<number, ResponseBody>>

/** Declarative description of a route: documentation plus schemas, enforced by the Validation plugin. */
export interface RouteSpec {
  summary?: string
  description?: string
  tags?: readonly string[]
  operationId?: string
  params?: TSchema
  query?: TSchema
  body?: TSchema
  response?: ResponseMap
  /** Requires a principal from the Auth plugin; the request is answered 401 without one. */
  auth?: boolean
  /** The error statuses this route answers with, and the exception classes that produce them. */
  errors?: readonly ErrorEntry[]
  /** Keeps the route out of the API document. */
  hidden?: boolean
  /** Largest request body this route accepts, in bytes (a positive safe integer). Replaces the transport's limit (1 MiB by default) for this route. */
  bodyLimit?: number
}

/** The route a request matched. */
export interface MatchedRoute {
  method: string
  pattern: string
  meta: RouteMeta
}

/** What handlers receive once Validation has checked and coerced the request. */
export type ParamsOf<S extends RouteSpec> = S extends { params: infer P extends TSchema } ? Static<P> : Params
export type QueryOf<S extends RouteSpec> = S extends { query: infer Q extends TSchema } ? Static<Q> : QueryParams
export type BodyOf<S extends RouteSpec> = S extends { body: infer B extends TSchema } ? Static<B> : unknown

type StaticBody<B> = B extends EmptyBody ? undefined : B extends TSchema ? Static<B> : never
type SuccessStatus<R> = { [K in keyof R & number]: `${K}` extends `2${number}` ? K : never }[keyof R & number]
type IsUnion<T, U = T> = [T] extends [never] ? false : T extends U ? ([U] extends [T] ? false : true) : never
type PlainBody<B> = B extends EmptyBody ? void | undefined | null : StaticBody<B>

/** Optional reply headers, as `ctx.reply` takes them. */
export type ReplyHeaders = Record<string, string | readonly string[]>

/** The body a spec declares for a status: `undefined` for `Empty`, `never` for a status it does not declare. */
export type ResponseOf<S extends RouteSpec, K extends number> = S extends { response: infer R extends ResponseMap }
  ? K extends keyof R ? StaticBody<R[K]> : never
  : never

/** The statuses a spec declares; any number when it declares none. */
export type ReplyStatusOf<S extends RouteSpec> = S extends { response: infer R extends ResponseMap } ? keyof R & number : number

/** What follows the status in `ctx.reply(status, ...)`. */
export type ReplyArgsOf<S extends RouteSpec, K extends number> = S extends { response: infer R extends ResponseMap }
  ? K extends keyof R
    ? R[K] extends EmptyBody ? [body?: undefined, headers?: ReplyHeaders] : [body: StaticBody<R[K]>, headers?: ReplyHeaders]
    : never
  : [body?: unknown, headers?: ReplyHeaders]

/** What a handler may return plainly: the body of the single 2xx status, anything when the spec declares no 2xx, nothing when it declares several. */
export type ReturnOf<S extends RouteSpec> = S extends { response: infer R extends ResponseMap }
  ? [SuccessStatus<R>] extends [never] ? unknown
    : IsUnion<SuccessStatus<R>> extends true ? never : PlainBody<R[SuccessStatus<R>]>
  : unknown

/** Identity helper that preserves the spec's literal type so `Ctx<typeof spec>` can use it. */
export function route<const S extends RouteSpec>(spec: S): Readonly<S> {
  return Object.freeze(spec)
}
