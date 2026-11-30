import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type as t } from 'typebox'
import { Kovex, type KovexOptions } from '../src/app/app.ts'
import { Phase } from '../src/app/request/pipeline.ts'
import { Auth, createApiKeyStrategy } from '../src/plugins/auth/auth.ts'
import { createHealth, HealthDefaults } from '../src/plugins/health/health.ts'
import { RateLimit } from '../src/plugins/rate-limit/rate-limit.ts'
import { Validation } from '../src/plugins/validation/validation.ts'
import { route } from '../src/routing/spec.ts'
import type { ErrorBody } from '../src/support/errors/error-body.ts'
import { HttpError } from '../src/support/errors/errors.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { createLogger, type Fields, type Logger } from '../src/support/logging/logger.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'

const OK = 200
const BAD_REQUEST = 400
const UNAUTHORIZED = 401
const NOT_FOUND = 404
const METHOD_NOT_ALLOWED = 405
const CONFLICT = 409
const UNPROCESSABLE = 422
const TOO_MANY = 429
const INTERNAL = 500
const UNAVAILABLE = 503
const PROBLEM_JSON = 'application/problem+json'
const JSON_TYPE = 'application/json; charset=utf-8'
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
const OVERLOADED_MS = HealthDefaults.MaxEventLoopDelayMs + 1

class UserNotFound extends Error {}
class EmailTaken extends Error {}

const userNotFound = { status: NOT_FOUND, when: UserNotFound, code: 'USER_NOT_FOUND' } as const

const silent = createLogger({ level: 'silent' })
const newApp = (options: KovexOptions = {}): Kovex => new Kovex({ logger: silent, handleSignals: false, ...options })

interface Recorded { level: string; message: string }

function recordingLogger(lines: Recorded[]): Logger {
  const record = (level: string) => (message: string, _fields?: Fields): void => { lines.push({ level, message }) }
  const logger: Logger = { ...silent, debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error'), child: () => logger }
  return logger
}

async function call(app: Kovex, target: string, init: { method?: string; headers?: Record<string, string> } = {}): Promise<RecordingResponder> {
  const responder = new RecordingResponder()
  await app.handler()(rawRequest({ method: init.method ?? HttpMethod.GET, target, headers: init.headers ?? {} }), responder)
  return responder
}

const bodyOf = (res: RecordingResponder): Record<string, unknown> => JSON.parse(String(res.body))
const count = (lines: readonly Recorded[], message: string): number => lines.filter((line) => line.message === message).length

describe('error entries', () => {
  test('a route entry turns a domain exception into its status, in the default problem shape', async () => {
    const app = newApp()
    app.get('/users/:id', route({ errors: [userNotFound] }), () => { throw new UserNotFound('user 7 not found') })
    const res = await call(app, '/users/7')
    assert.equal(res.status, NOT_FOUND)
    assert.equal(res.headers['content-type'], PROBLEM_JSON)
    assert.deepEqual(bodyOf(res), {
      type: 'about:blank', title: 'Not Found', status: NOT_FOUND, code: 'USER_NOT_FOUND', instance: '/users/7', detail: 'user 7 not found'
    })
  })

  test('an app entry applies to every route, and to an interceptor that throws before the handler', async () => {
    const app = newApp({ errors: [userNotFound] })
    app.intercept(Phase.Security, (ctx, next) => { if (ctx.path === '/guarded') throw new UserNotFound('no session user'); return next() })
    app.get('/a', () => { throw new UserNotFound('a') })
    app.get('/guarded', () => 'never')
    for (const target of ['/a', '/guarded']) {
      const res = await call(app, target)
      assert.equal(res.status, NOT_FOUND)
      assert.equal(bodyOf(res).code, 'USER_NOT_FOUND')
    }
  })

  test('a route entry wins over an app entry for the same class', async () => {
    const app = newApp({ errors: [{ status: CONFLICT, when: UserNotFound }] })
    app.get('/a', route({ errors: [userNotFound] }), () => { throw new UserNotFound('a') })
    assert.equal((await call(app, '/a')).status, NOT_FOUND)
  })

  test('an entry with a status outside 400 to 599 stops the app at start-up, naming the route', () => {
    const app = newApp()
    app.get('/x', { errors: [{ status: OK, when: UserNotFound }] }, () => 'ok')
    assert.throws(() => app.handler(), /GET \/x: error entry status 200 is not between 400 and 599/)
  })

  test('an entry naming Error leaves framework, plugin and HttpError statuses alone', async () => {
    const app = newApp({ errors: [{ status: INTERNAL, when: Error, code: 'BOOM' }] })
    app.install(Auth, { strategies: [createApiKeyStrategy(new Map())] })
    app.get('/boom', () => { throw new EmailTaken('taken') })
    app.get('/conflict', () => { throw new HttpError(CONFLICT, 'x') })
    app.get('/private', route({ auth: true }), () => 'never')
    assert.equal(bodyOf(await call(app, '/boom')).code, 'BOOM')
    assert.equal((await call(app, '/conflict')).status, CONFLICT)
    assert.equal((await call(app, '/missing')).status, NOT_FOUND)
    assert.equal((await call(app, '/boom', { method: HttpMethod.POST })).status, METHOD_NOT_ALLOWED)
    const refused = await call(app, '/private')
    assert.equal(refused.status, UNAUTHORIZED)
    assert.equal(bodyOf(refused).code, 'UNAUTHORIZED')
  })

  test('a route whose errors key is undefined starts', async () => {
    const app = newApp()
    app.get('/x', { errors: undefined }, () => 'ok')
    assert.equal((await call(app, '/x')).status, OK)
  })

  test('an HttpError content type header in any letter case gives way to the error body type', async () => {
    const app = newApp()
    app.get('/x', () => { throw new HttpError(BAD_REQUEST, 'x', { headers: { 'Content-Type': 'text/plain' } }) })
    const res = await call(app, '/x')
    assert.deepEqual(Object.entries(res.headers).filter(([name]) => name.toLowerCase() === 'content-type'), [['content-type', PROBLEM_JSON]])
  })

  test('errorContract refuses what start-up refuses, so a build fails with the same message', () => {
    const app = newApp({ errors: [{ status: OK, when: UserNotFound }] })
    assert.throws(() => app.errorContract(), /new Kovex\(\{ errors \}\): error entry status 200 is not between 400 and 599/)
  })

  test('an app entry naming HttpError stops the app at start-up', () => {
    const app = newApp({ errors: [{ status: NOT_FOUND, when: HttpError }] })
    assert.throws(() => app.handler(), /new Kovex\(\{ errors \}\): error entry for status 404 names HttpError/)
  })
})

const codeAndMessage: ErrorBody = {
  schema: t.Object({ code: t.String(), message: t.String() }),
  format: (failure) => ({ code: failure.code, message: failure.message })
}

describe('the app error body', () => {
  test('an app-defined error body shapes every error: a mapped exception, an HttpError, an unmatched path, a wrong method and an unmapped exception', async () => {
    const app = newApp({ errorBody: codeAndMessage, errors: [userNotFound] })
    app.get('/mapped', () => { throw new UserNotFound('gone') })
    app.get('/http', () => { throw new HttpError(CONFLICT, 'email taken') })
    app.get('/crash', () => { throw new EmailTaken('secret') })
    const cases = [
      { target: '/mapped', status: NOT_FOUND, code: 'USER_NOT_FOUND' },
      { target: '/http', status: CONFLICT, code: 'CONFLICT' },
      { target: '/missing', status: NOT_FOUND, code: 'NOT_FOUND' },
      { target: '/mapped', method: HttpMethod.POST, status: METHOD_NOT_ALLOWED, code: 'METHOD_NOT_ALLOWED' },
      { target: '/crash', status: INTERNAL, code: 'INTERNAL_SERVER_ERROR' }
    ]
    for (const { target, method, status, code } of cases) {
      const res = await call(app, target, { method })
      assert.equal(res.status, status)
      assert.equal(res.headers['content-type'], JSON_TYPE)
      const body = bodyOf(res)
      assert.deepEqual(Object.keys(body).sort(), ['code', 'message'])
      assert.equal(body.code, code)
      if (status === METHOD_NOT_ALLOWED) assert.equal(res.headers.allow, 'GET, HEAD')
      if (status === INTERNAL) assert.equal(body.message, 'Internal Server Error')
    }
  })

  test('a format that throws answers 500 with no body, logged once, with the request id', async () => {
    const lines: Recorded[] = []
    const app = newApp({ logger: recordingLogger(lines), errorBody: { schema: t.Object({}), format: () => { throw new Error('format bug') } } })
    const res = await call(app, '/missing')
    assert.equal(res.status, INTERNAL)
    assert.equal(res.body, null)
    assert.equal(typeof res.headers['x-request-id'], 'string')
    assert.equal(res.headers['content-type'], undefined)
    assert.equal(count(lines, LogEvent.ErrorFormatFailed), 1)
  })

  test('a format that returns a BigInt does the same', async () => {
    const lines: Recorded[] = []
    const app = newApp({ logger: recordingLogger(lines), errorBody: { schema: t.Object({ n: t.BigInt() }), format: () => ({ n: 1n }) } })
    const res = await call(app, '/missing')
    assert.equal(res.status, INTERNAL)
    assert.equal(res.body, null)
    assert.equal(typeof res.headers['x-request-id'], 'string')
    assert.equal(count(lines, LogEvent.ErrorFormatFailed), 1)
  })
})

const withAuth = (app: Kovex): Kovex => {
  app.install(Auth, { strategies: [createApiKeyStrategy(new Map())] })
  app.get('/me', route({ auth: true }), () => 'me')
  return app
}

const shedding = (app: Kovex): Kovex => app.install(createHealth(() => ({ p99DelayMs: () => OVERLOADED_MS })))

describe('plugin refusals use the app error body', () => {
  test('Auth answers 401 with www-authenticate and the code UNAUTHORIZED', async () => {
    const res = await call(withAuth(newApp({ errorBody: codeAndMessage })), '/me')
    assert.equal(res.status, UNAUTHORIZED)
    assert.equal(typeof res.headers['www-authenticate'], 'string')
    assert.equal(res.headers['content-type'], JSON_TYPE)
    assert.equal(bodyOf(res).code, 'UNAUTHORIZED')
  })

  test('RateLimit answers 429 with retry-after and the code RATE_LIMITED', async () => {
    const app = newApp({ errorBody: codeAndMessage })
    app.install(RateLimit, { max: 1, windowMs: 60_000 })
    app.get('/a', () => 'ok')
    assert.equal((await call(app, '/a')).status, OK)
    const res = await call(app, '/a')
    assert.equal(res.status, TOO_MANY)
    assert.equal(typeof res.headers['retry-after'], 'string')
    assert.equal(bodyOf(res).code, 'RATE_LIMITED')
  })

  test('Health shedding answers 503 with retry-after and the code OVERLOADED', async () => {
    const app = shedding(newApp({ errorBody: codeAndMessage }))
    app.get('/a', () => 'ok')
    const res = await call(app, '/a')
    assert.equal(res.status, UNAVAILABLE)
    assert.equal(typeof res.headers['retry-after'], 'string')
    assert.equal(bodyOf(res).code, 'OVERLOADED')
  })

  test('Validation answers with the code VALIDATION_FAILED and its field errors under details', async () => {
    const app = newApp()
    app.install(Validation)
    app.get('/items/:id', route({ params: t.Object({ id: t.Integer() }) }), () => 'ok')
    const res = await call(app, '/items/abc')
    assert.equal(res.status, UNPROCESSABLE)
    const body = bodyOf(res)
    assert.equal(body.code, 'VALIDATION_FAILED')
    assert.equal('errors' in body, false)
    assert.ok(Array.isArray(body.details))
    assert.deepEqual(Object.keys(Object(body.details[0])).sort(), ['in', 'message', 'path'])
  })

  test('ContentNegotiation marks a malformed body with the code MALFORMED_BODY', async () => {
    const { ContentNegotiation } = await import('../src/plugins/content-negotiation/content-negotiation.ts')
    const app = newApp()
    app.install(ContentNegotiation)
    app.post('/a', () => 'ok')
    const responder = new RecordingResponder()
    const raw = { ...rawRequest({ method: HttpMethod.POST, target: '/a', headers: { 'content-type': 'application/json' } }), hasBody: true, body: Buffer.from('{') }
    await app.handler()(raw, responder)
    assert.equal(responder.status, BAD_REQUEST)
    assert.equal(bodyOf(responder).code, 'MALFORMED_BODY')
  })

  test('a browser Accept gets a plugin refusal as the status with an empty body and its headers', async () => {
    const res = await call(withAuth(newApp()), '/me', { headers: { accept: BROWSER_ACCEPT } })
    assert.equal(res.status, UNAUTHORIZED)
    assert.equal(res.body, null)
    assert.equal(typeof res.headers['www-authenticate'], 'string')
    assert.equal(res.headers['content-type'], undefined)
    assert.equal(res.headers.vary, 'accept')
  })

  test('ctx.fail does not log: a shed request leaves no unhandled error line', async () => {
    const lines: Recorded[] = []
    const app = shedding(newApp({ logger: recordingLogger(lines) }))
    app.get('/a', () => 'ok')
    assert.equal((await call(app, '/a')).status, UNAVAILABLE)
    assert.equal(count(lines, LogEvent.UnhandledError), 0)
  })

  test('a handler that throws a 503 HttpError is logged once', async () => {
    const lines: Recorded[] = []
    const app = newApp({ logger: recordingLogger(lines) })
    app.get('/a', () => { throw new HttpError(UNAVAILABLE, 'x') })
    assert.equal((await call(app, '/a')).status, UNAVAILABLE)
    assert.equal(count(lines, LogEvent.UnhandledError), 1)
  })
})
