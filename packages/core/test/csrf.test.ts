import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, ErrorCode, HeaderValue, HttpError, HttpHeader, HttpMethod, HttpStatus, MediaType, createLogger } from '../src/index.ts'
import { inject, type InjectResponse } from '../src/testing/index.ts'
import { CookieSigner } from '../src/plugins/cookies/index.ts'
import { ContentNegotiation, jsonCodec } from '../src/plugins/content-negotiation/index.ts'
import { Docs } from '../src/plugins/docs/index.ts'
import { FORM_CSRF_FIELD, formCodec, multipartCodec } from '../src/plugins/forms/index.ts'
import { FormDefaults } from '../src/plugins/forms/form-limits.ts'
import { randomToken } from '../src/plugins/session/session.ts'
import { MemorySessionStore, Session, createSessionStrategy, csrfTokenOf, logIn, sessionOf, type SessionConfig } from '../src/plugins/session/index.ts'
import { BOUNDARY, filePart, multipartBody, multipartHeaders, textPart } from './helpers/multipart.ts'
import { present, record, text } from '../../../test-support/values.ts'

const SECRET = 's'.repeat(32)
const COOKIE_NAME = 'kovex.sid'
const TTL_MS = 5_000
const TOKEN_BYTES = 32
const ALICE = { subject: 'alice', claims: {} }
const STORE_CAPACITY = 3
const ANONYMOUS_VISITORS = 3
const CUSTOM_METHOD = 'PURGE'
const FORM_HEADERS = { [HttpHeader.ContentType]: MediaType.Form }

function appWith(config: Partial<SessionConfig> = {}): Kovex {
  const app = new Kovex({ handleSignals: false, dev: true, logger: createLogger({ level: 'silent' }) })
  app.install(Session, { secrets: [SECRET], ...config })
  app.install(ContentNegotiation, { codecs: [jsonCodec, formCodec(), multipartCodec()] })
  app.install(Docs, { info: { title: 'Test API', version: '1.0' } })
  app.get('/token', (ctx) => csrfTokenOf(ctx))
  app.get('/open', () => 'ok')
  app.post('/act', (ctx) => ({ body: ctx.body ?? null }))
  app.put('/act', () => 'ok')
  app.patch('/act', () => 'ok')
  app.delete('/act', () => 'ok')
  app.route(CUSTOM_METHOD, '/act', () => 'ok')
  app.route(HttpMethod.OPTIONS, '/open', () => 'ok')
  app.post('/login', (ctx) => { logIn(ctx, ALICE); return 'in' })
  app.get('/seed', (ctx) => { sessionOf(ctx).set('seed', 1); return 'ok' })
  return app
}

const pairOf = (response: InjectResponse): string => present(text(response.headers[HttpHeader.SetCookie]).split(';')[0])

interface Visitor { readonly app: Kovex, readonly cookie: string, readonly token: string }

async function visitor(config: Partial<SessionConfig> = {}): Promise<Visitor> {
  const app = appWith(config)
  const response = await inject(app, { path: '/token' })
  return { app, cookie: pairOf(response), token: response.text() }
}

const post = (v: Visitor, headers: Record<string, string> = {}, extra: { path?: string, method?: string, body?: string | Buffer } = {}): Promise<InjectResponse> =>
  inject(v.app, { method: extra.method ?? HttpMethod.POST, path: extra.path ?? '/act', headers: { cookie: v.cookie, ...headers }, ...(extra.body === undefined ? {} : { body: extra.body }) })

test('a POST with the session cookie and no token is answered 403 CSRF_REJECTED', async () => {
  const response = await post(await visitor())
  assert.equal(response.status, HttpStatus.Forbidden)
  assert.equal(record(response.json()).code, ErrorCode.CsrfRejected)
})

test('a POST with the token in x-csrf-token passes', async () => {
  const v = await visitor()
  assert.equal((await post(v, { [HttpHeader.XCsrfToken]: v.token })).status, HttpStatus.OK)
})

test('the token is 32 random bytes in base64url and differs between sessions', async () => {
  const first = await visitor()
  const second = await visitor()
  assert.equal(Buffer.from(first.token, 'base64url').length, TOKEN_BYTES)
  assert.match(first.token, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(first.token, second.token)
})

test('a form post with the token in _csrf passes, and the handler body has no _csrf', async () => {
  const v = await visitor()
  const response = await post(v, FORM_HEADERS, { body: `a=1&${FORM_CSRF_FIELD}=${v.token}` })
  assert.equal(response.status, HttpStatus.OK)
  assert.deepEqual(record(response.json()).body, { a: '1' })
})

test('a form post with a _csrf of the wrong value is refused', async () => {
  const v = await visitor()
  assert.equal((await post(v, FORM_HEADERS, { body: `${FORM_CSRF_FIELD}=wrong` })).status, HttpStatus.Forbidden)
})

test('a multipart post with _csrf passes', async () => {
  const v = await visitor()
  const body = multipartBody([textPart('a', '1'), textPart(FORM_CSRF_FIELD, v.token)])
  assert.equal((await post(v, multipartHeaders(BOUNDARY), { body })).status, HttpStatus.OK)
})

const fillerFields = (count: number): string[] => Array.from({ length: count }, (_, index) => `f${index}`)

test('a multipart body with more fields than the limit is refused by the CSRF lookup as the form itself would be', async () => {
  const v = await visitor()
  const filler = fillerFields(FormDefaults.maxFields).map((name) => textPart(name, '1'))
  const body = multipartBody([...filler, textPart(FORM_CSRF_FIELD, v.token)])
  assert.equal((await post(v, multipartHeaders(BOUNDARY), { body })).status, HttpStatus.Forbidden)
})

test('a urlencoded body with more fields than the limit is refused by the CSRF lookup as the form itself would be', async () => {
  const v = await visitor()
  const filler = fillerFields(FormDefaults.maxFields).map((name) => `${name}=1`)
  const body = [...filler, `${FORM_CSRF_FIELD}=${v.token}`].join('&')
  assert.equal((await post(v, FORM_HEADERS, { body })).status, HttpStatus.Forbidden)
})

test('the token is found as the last of the fields the limit allows', async () => {
  const v = await visitor()
  const filler = fillerFields(FormDefaults.maxFields - 1).map((name) => textPart(name, '1'))
  const body = multipartBody([...filler, textPart(FORM_CSRF_FIELD, v.token)])
  assert.equal((await post(v, multipartHeaders(BOUNDARY), { body })).status, HttpStatus.OK)
})

test('a token in a JSON body is not accepted', async () => {
  const v = await visitor()
  const response = await post(v, { [HttpHeader.ContentType]: MediaType.Json }, { body: JSON.stringify({ [FORM_CSRF_FIELD]: v.token }) })
  assert.equal(response.status, HttpStatus.Forbidden)
})

test('a token in the query string is not accepted', async () => {
  const v = await visitor()
  const response = await post(v, {}, { path: `/act?${FORM_CSRF_FIELD}=${v.token}&token=${v.token}` })
  assert.equal(response.status, HttpStatus.Forbidden)
})

test('a wrong token of the same length is refused', async () => {
  const v = await visitor()
  const wrong = `${v.token.slice(0, -1)}${v.token.endsWith('A') ? 'B' : 'A'}`
  assert.equal((await post(v, { [HttpHeader.XCsrfToken]: wrong })).status, HttpStatus.Forbidden)
})

test('a token of another length is refused', async () => {
  const v = await visitor()
  assert.equal((await post(v, { [HttpHeader.XCsrfToken]: v.token.slice(1) })).status, HttpStatus.Forbidden)
  assert.equal((await post(v, { [HttpHeader.XCsrfToken]: `${v.token}A` })).status, HttpStatus.Forbidden)
})

test('an empty token is refused, in the header and in the form field', async () => {
  const v = await visitor()
  assert.equal((await post(v, { [HttpHeader.XCsrfToken]: '' })).status, HttpStatus.Forbidden)
  assert.equal((await post(v, FORM_HEADERS, { body: `${FORM_CSRF_FIELD}=` })).status, HttpStatus.Forbidden)
})

test('the token of another session is refused', async () => {
  const mine = await visitor()
  const theirs = await visitor()
  assert.equal((await post(mine, { [HttpHeader.XCsrfToken]: theirs.token })).status, HttpStatus.Forbidden)
})

test('a token that arrives twice is refused', async () => {
  const v = await visitor()
  assert.equal((await post(v, { [HttpHeader.XCsrfToken]: `${v.token}, ${v.token}` })).status, HttpStatus.Forbidden)
})

test('PUT, PATCH and DELETE are checked', async () => {
  const v = await visitor()
  for (const method of [HttpMethod.PUT, HttpMethod.PATCH, HttpMethod.DELETE]) {
    assert.equal((await post(v, {}, { method })).status, HttpStatus.Forbidden, method)
    assert.equal((await post(v, { [HttpHeader.XCsrfToken]: v.token }, { method })).status, HttpStatus.OK, method)
  }
})

test('a lowercase method never reaches a handler without the token', async () => {
  const v = await visitor()
  assert.notEqual((await post(v, {}, { method: 'post' })).status, HttpStatus.OK)
})

test('a POST without a session cookie is not checked', async () => {
  const response = await inject(appWith(), { method: HttpMethod.POST, path: '/act' })
  assert.equal(response.status, HttpStatus.OK)
})

test('a cookie for an expired session starts a new session, and its login POST is not refused', async () => {
  let now = 0
  const app = appWith({ store: new MemorySessionStore({ now: () => now }), ttlMs: TTL_MS })
  const cookie = pairOf(await inject(app, { path: '/seed' }))
  now = TTL_MS
  const response = await inject(app, { method: HttpMethod.POST, path: '/login', headers: { cookie } })
  assert.equal(response.status, HttpStatus.OK)
  assert.equal(response.text(), 'in')
})

test('a forged session cookie is not checked, as it carries no session', async () => {
  const forged = `${COOKIE_NAME}=${encodeURIComponent(new CookieSigner(['o'.repeat(32)]).sign(COOKIE_NAME, 'x'))}`
  const response = await inject(appWith(), { method: HttpMethod.POST, path: '/act', headers: { cookie: forged } })
  assert.equal(response.status, HttpStatus.OK)
})

test('logging in gives the new session its own token', async () => {
  const v = await visitor()
  const loggedIn = await post(v, { [HttpHeader.XCsrfToken]: v.token }, { path: '/login' })
  const fresh = await inject(v.app, { path: '/token', headers: { cookie: pairOf(loggedIn) } })
  assert.notEqual(fresh.text(), v.token)
  const stale = await inject(v.app, { method: HttpMethod.POST, path: '/act', headers: { cookie: pairOf(loggedIn), [HttpHeader.XCsrfToken]: v.token } })
  assert.equal(stale.status, HttpStatus.Forbidden)
})

test('a custom method is checked as well', async () => {
  const v = await visitor()
  assert.equal((await post(v, {}, { method: CUSTOM_METHOD })).status, HttpStatus.Forbidden)
  assert.equal((await post(v, { [HttpHeader.XCsrfToken]: v.token }, { method: CUSTOM_METHOD })).status, HttpStatus.OK)
})

test('a _csrf sent as a file part is not accepted', async () => {
  const v = await visitor()
  const body = multipartBody([filePart(FORM_CSRF_FIELD, 'token.txt', v.token)])
  assert.equal((await post(v, multipartHeaders(BOUNDARY), { body })).status, HttpStatus.Forbidden)
})

test('a malformed JSON body without the token is refused 403 before it is refused 400', async () => {
  const v = await visitor()
  const response = await post(v, { [HttpHeader.ContentType]: MediaType.Json }, { body: '{' })
  assert.equal(response.status, HttpStatus.Forbidden)
})

test('an OPTIONS request is not checked', async () => {
  const v = await visitor()
  assert.equal((await post(v, {}, { method: HttpMethod.OPTIONS, path: '/open' })).status, HttpStatus.OK)
})

test('randomToken gives base64url text of the requested bytes, new each time', () => {
  const token = randomToken(TOKEN_BYTES)
  assert.match(token, /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(token, randomToken(TOKEN_BYTES))
})

test('GET and HEAD are not checked', async () => {
  const v = await visitor()
  assert.equal((await post(v, {}, { method: HttpMethod.GET, path: '/open' })).status, HttpStatus.OK)
  assert.equal((await post(v, {}, { method: HttpMethod.HEAD, path: '/open' })).status, HttpStatus.OK)
})

test('csrf: false turns the check off', async () => {
  const v = await visitor({ csrf: false })
  assert.equal((await post(v)).status, HttpStatus.OK)
})

test('the 403 is listed for unsafe-method routes in the API document', async () => {
  const document = record((await inject(appWith(), { path: '/openapi.json' })).json())
  const paths = record(document.paths)
  const act = record(paths['/act'])
  for (const method of ['post', 'put', 'patch', 'delete', CUSTOM_METHOD.toLowerCase()]) assert.ok(record(record(act[method]).responses)['403'], method)
  assert.equal(record(record(record(paths['/open']).get).responses)['403'], undefined)
})

test('anonymous token requests do not log a user out', async () => {
  const app = appWith({ store: new MemorySessionStore({ maxSessions: STORE_CAPACITY }) })
  const sessionStrategy = createSessionStrategy()
  app.get('/me', async (ctx) => {
    if (await sessionStrategy.authenticate(ctx) === undefined) throw new HttpError(HttpStatus.Unauthorized, 'not signed in')
    return 'signed in'
  })
  const login = await inject(app, { method: HttpMethod.POST, path: '/login' })
  for (let visitor = 0; visitor < ANONYMOUS_VISITORS; visitor++) await inject(app, { path: '/token' })
  const me = await inject(app, { path: '/me', headers: { cookie: pairOf(login) } })
  assert.equal(me.status, HttpStatus.OK)
})

test('an unsafe request to an unknown path with a session cookie is 404, not 403', async () => {
  const response = await post(await visitor(), {}, { path: '/missing' })
  assert.equal(response.status, HttpStatus.NotFound)
})

test('an unsafe request to a known path with the wrong method and a session cookie is 405, not 403', async () => {
  const response = await post(await visitor(), {}, { path: '/open' })
  assert.equal(response.status, HttpStatus.MethodNotAllowed)
})

test('a cross-site unsafe request with no session is refused', async () => {
  const response = await inject(appWith(), { method: HttpMethod.POST, path: '/act', headers: { [HttpHeader.SecFetchSite]: HeaderValue.CrossSite } })
  assert.equal(response.status, HttpStatus.Forbidden)
  assert.equal(record(response.json()).code, ErrorCode.CsrfRejected)
})

test('a same-origin unsafe request with no session passes', async () => {
  const response = await inject(appWith(), { method: HttpMethod.POST, path: '/act', headers: { [HttpHeader.SecFetchSite]: HeaderValue.SameOrigin } })
  assert.equal(response.status, HttpStatus.OK)
})

test('an unsafe request with no session and no Sec-Fetch-Site passes', async () => {
  const response = await inject(appWith(), { method: HttpMethod.POST, path: '/act' })
  assert.equal(response.status, HttpStatus.OK)
})

const CROSS_SITE = { [HttpHeader.SecFetchSite]: HeaderValue.CrossSite }
const SAME_SITE = { [HttpHeader.SecFetchSite]: 'same-site' }
const HOOK_PATH = '/hook'
const MISSING_PATH = '/nope'

async function liveSession(app: Kovex): Promise<Visitor> {
  const response = await inject(app, { path: '/token' })
  return { app, cookie: pairOf(response), token: response.text() }
}

test('a custom fallback handler runs for an unsafe request to an unmatched path, which CSRF does not cover', async () => {
  const app = appWith()
  let changedState = false
  app.intercept('fallback', async (ctx, next) => {
    if (ctx.method === HttpMethod.POST && ctx.path === HOOK_PATH) changedState = true
    return next()
  })
  const v = await liveSession(app)
  const response = await post(v, CROSS_SITE, { path: HOOK_PATH })
  assert.equal(response.status, HttpStatus.NotFound)
  assert.equal(changedState, true)
})

test('an unsafe request to an unmatched path with a live session and no token runs no route handler and is 404', async () => {
  const app = appWith()
  let routeRan = false
  app.post('/flagged', () => { routeRan = true; return 'ok' })
  const v = await liveSession(app)
  const response = await post(v, {}, { path: MISSING_PATH })
  assert.equal(response.status, HttpStatus.NotFound)
  assert.equal(routeRan, false)
})

test('a cross-site request with a live session and the right token passes', async () => {
  const v = await visitor()
  const response = await post(v, { ...CROSS_SITE, [HttpHeader.XCsrfToken]: v.token })
  assert.equal(response.status, HttpStatus.OK)
})

test('a cross-site request with a live session and a wrong token is refused CSRF_REJECTED', async () => {
  const response = await post(await visitor(), { ...CROSS_SITE, [HttpHeader.XCsrfToken]: 'wrong' })
  assert.equal(response.status, HttpStatus.Forbidden)
  assert.equal(record(response.json()).code, ErrorCode.CsrfRejected)
})

test('a cross-site request with no session and a malformed JSON body is refused CSRF_REJECTED before the body is parsed', async () => {
  const response = await inject(appWith(), { method: HttpMethod.POST, path: '/act', headers: { ...CROSS_SITE, [HttpHeader.ContentType]: MediaType.Json }, body: '{' })
  assert.equal(response.status, HttpStatus.Forbidden)
  assert.equal(record(response.json()).code, ErrorCode.CsrfRejected)
})

test('a same-site unsafe request with no session passes, so a sibling subdomain can start a login', async () => {
  const response = await inject(appWith(), { method: HttpMethod.POST, path: '/login', headers: SAME_SITE })
  assert.equal(response.status, HttpStatus.OK)
})
