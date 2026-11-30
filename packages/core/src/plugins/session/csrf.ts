import { Phase } from '../../app/request/pipeline.ts'
import type { KovexBuilder } from '../../app/builder.ts'
import type { Ctx } from '../../context/ctx.ts'
import { ErrorCode } from '../../support/errors/error-code.ts'
import { HttpError } from '../../support/errors/errors.ts'
import { constantTimeEqual } from '../../support/hmac.ts'
import { HeaderValue, HttpHeader } from '../../support/http/http-header.ts'
import { HttpMethod } from '../../support/http/http-method.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { FORM_CSRF_FIELD } from '../forms/form-limits.ts'
import { formField } from '../forms/form-field.ts'
import { sessionOf } from './session-of.ts'
import { SessionMessage } from './session-messages.ts'
import { CSRF_SESSION_KEY, SessionDefaults, randomToken } from './session.ts'

const TRACE_METHOD = 'TRACE'
const SAFE_METHODS: ReadonlySet<string> = new Set([HttpMethod.GET, HttpMethod.HEAD, HttpMethod.OPTIONS, TRACE_METHOD])

const needsToken = (method: string): boolean => !SAFE_METHODS.has(method)

const isToken = (value: unknown): value is string => typeof value === 'string'

/** The CSRF token of this request's session. It is created on first use, so a client can fetch it and send it back. */
export function csrfTokenOf(ctx: Ctx): string {
  const session = sessionOf(ctx)
  const existing = session.get(CSRF_SESSION_KEY, isToken)
  if (existing !== undefined) return existing
  const token = randomToken(SessionDefaults.CsrfTokenBytes)
  session.set(CSRF_SESSION_KEY, token)
  return token
}

/** Read from the header or the form field, never from the query or a JSON body: a query string is logged and replayed, and a cross-site form cannot send JSON. */
function presentedToken(ctx: Ctx): string | undefined {
  return ctx.headers[HttpHeader.XCsrfToken] ?? formField(ctx.rawBody, ctx.headers[HttpHeader.ContentType] ?? '', FORM_CSRF_FIELD)
}

function isAcceptable(ctx: Ctx): boolean {
  const expected = sessionOf(ctx).get(CSRF_SESSION_KEY, isToken)
  const presented = presentedToken(ctx)
  return expected !== undefined && presented !== undefined && constantTimeEqual(expected, presented)
}

/** A browser marks a request that another site started; a client that sends no such header is not blocked. */
const isCrossSite = (ctx: Ctx): boolean => ctx.headers[HttpHeader.SecFetchSite] === HeaderValue.CrossSite

function isRefused(ctx: Ctx): boolean {
  if (ctx.route === undefined || !needsToken(ctx.method)) return false
  return sessionOf(ctx).isNew ? isCrossSite(ctx) : !isAcceptable(ctx)
}

/** A live session is checked for its token. A new session has no cookie to ride on, so only a request the browser marks cross-site is refused: it would sign the visitor in to another account. */
export function installCsrf(app: KovexBuilder): void {
  app.declareError({ status: HttpStatus.Forbidden, description: SessionMessage.csrfRejected, appliesTo: (route) => needsToken(route.method) })
  app.intercept(Phase.Security, (ctx, next) => {
    if (!isRefused(ctx)) return next()
    return Promise.resolve(ctx.fail(new HttpError(HttpStatus.Forbidden, SessionMessage.csrfRejected, { code: ErrorCode.CsrfRejected })))
  })
}
