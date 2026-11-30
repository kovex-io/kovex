import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type as t } from 'typebox'
import { Kovex } from '../src/app/app.ts'
import { Auth } from '../src/plugins/auth/auth.ts'
import { AcceptMode, ContentNegotiation } from '../src/plugins/content-negotiation/content-negotiation.ts'
import { createHealth, HealthDefaults } from '../src/plugins/health/health.ts'
import { RateLimit } from '../src/plugins/rate-limit/rate-limit.ts'
import { Validation } from '../src/plugins/validation/validation.ts'
import { errorStatusesOf, responseConflicts, type ErrorSources } from '../src/routing/error-contract.ts'
import type { RouteListing } from '../src/routing/route-table.ts'
import { route } from '../src/routing/spec.ts'
import { ProblemSchema } from '../src/support/errors/error-body.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { present } from '../../../test-support/values.ts'

const OK = 200
const BAD_REQUEST = 400
const UNAUTHORIZED = 401
const NOT_FOUND = 404
const NOT_ACCEPTABLE = 406
const CONFLICT = 409
const UNSUPPORTED_MEDIA_TYPE = 415
const UNPROCESSABLE = 422
const TOO_MANY = 429
const INTERNAL = 500
const UNAVAILABLE = 503
const WINDOW_MS = 1000

class UserNotFound extends Error {}
class UserGone extends Error {}

const Other = t.Object({ reason: t.String() })
const Item = t.Object({ name: t.String() })
const NO_SOURCES: ErrorSources = { appEntries: [], contributions: [] }
const listing = (method: string, pattern: string, meta: Record<string, unknown>): RouteListing => ({ method, pattern, meta })
const newApp = (): Kovex => new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })
const ok = (): string => 'ok'
const item = (): { name: string } => ({ name: 'a' })

function statuses(app: Kovex, pattern: string): number[] {
  const found = present(app.routes().find((entry) => entry.pattern === pattern))
  return errorStatusesOf(found, app.errorContract()).map((entry) => entry.status)
}

describe('the error statuses of a route', () => {
  test('a route with nothing declared can still send 500', () => {
    assert.deepEqual(errorStatusesOf(listing('GET', '/x', {}), NO_SOURCES), [{ status: INTERNAL, description: 'Internal Server Error' }])
  })

  test('route entries, app entries and applying contributions are merged, ascending, one per status', () => {
    const errors = [{ status: NOT_FOUND, when: UserNotFound, description: 'No such user' }, { status: NOT_FOUND, when: UserGone }]
    const sources: ErrorSources = {
      appEntries: [{ status: CONFLICT }],
      contributions: [{ status: UNAUTHORIZED, appliesTo: (entry) => entry.meta.auth === true }, { status: TOO_MANY }]
    }
    const expected = [
      { status: NOT_FOUND, description: 'No such user' },
      { status: CONFLICT, description: 'Conflict' },
      { status: TOO_MANY, description: 'Too Many Requests' },
      { status: INTERNAL, description: 'Internal Server Error' }
    ]
    assert.deepEqual(errorStatusesOf(listing('GET', '/users/:id', { errors }), sources), expected)
    assert.deepEqual(
      errorStatusesOf(listing('GET', '/users/:id', { errors, auth: true }), sources),
      [{ status: UNAUTHORIZED, description: 'Unauthorized' }, ...expected]
    )
  })

  test('the description of a status is the route entry\'s, then the app entry\'s, then the contribution\'s', () => {
    const sources: ErrorSources = {
      appEntries: [{ status: CONFLICT, description: 'from the app' }, { status: NOT_FOUND, description: 'from the app' }],
      contributions: [{ status: CONFLICT, description: 'from a plugin' }, { status: TOO_MANY, description: 'from a plugin' }]
    }
    const errors = [{ status: NOT_FOUND, description: 'from the route' }]
    assert.deepEqual(errorStatusesOf(listing('GET', '/x', { errors }), sources).map((entry) => entry.description),
      ['from the route', 'from the app', 'from a plugin', 'Internal Server Error'])
  })

  test('a status in response with another schema that is also an error status is a conflict', () => {
    const errors = [{ status: NOT_FOUND, when: UserNotFound }]
    const conflicting = listing('GET', '/users/:id', { response: { [OK]: Item, [NOT_FOUND]: Other }, errors })
    assert.deepEqual(responseConflicts([conflicting], NO_SOURCES, ProblemSchema),
      ['GET /users/:id: status 404 is declared in "response" and is also an error status of this route; one status has one body'])
    const same = listing('GET', '/users/:id', { response: { [NOT_FOUND]: ProblemSchema }, errors })
    assert.deepEqual(responseConflicts([same], NO_SOURCES, ProblemSchema), [])
    const internal = listing('GET', '/y', { response: { [INTERNAL]: Other } })
    assert.deepEqual(responseConflicts([internal], NO_SOURCES, ProblemSchema),
      ['GET /y: status 500 is declared in "response" and is also an error status of this route; one status has one body'])
  })
})

describe('an app and its plugins', () => {
  test('declareError refuses a status outside 400 to 599', () => {
    assert.throws(() => newApp().declareError({ status: OK }), RangeError)
    assert.throws(() => newApp().declareError({ status: 600 }), /declareError: status 600 is not between 400 and 599/)
  })

  test('declareError is refused once the app is frozen', () => {
    const app = newApp()
    app.handler()
    assert.throws(() => app.declareError({ status: TOO_MANY }), /Cannot modify Kovex/)
  })

  test('a conflicting response status stops the app at start-up', () => {
    const app = newApp()
    app.get('/users/:id', route({ response: { [NOT_FOUND]: Other }, errors: [{ status: NOT_FOUND, when: UserNotFound }] }), ok)
    assert.throws(() => app.handler(), /GET \/users\/:id: status 404 is declared in "response" and is also an error status of this route; one status has one body/)
  })

  test('the error contract carries the app entries and the schema and media type of the error body', () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false, errors: [{ status: CONFLICT }] })
    const contract = app.errorContract()
    assert.deepEqual(contract.appEntries, [{ status: CONFLICT }])
    assert.equal(contract.body.schema, ProblemSchema)
    assert.equal(contract.body.contentType, 'application/problem+json')
  })

  test('Validation declares the statuses it answers with', () => {
    const app = newApp().install(Validation, { status: UNPROCESSABLE })
    app.get('/checked', route({ query: Item }), ok).get('/plain', ok)
    assert.deepEqual(statuses(app, '/checked'), [UNPROCESSABLE, INTERNAL])
    assert.deepEqual(statuses(app, '/plain'), [INTERNAL])
  })

  test('Auth declares the statuses it answers with', () => {
    const app = newApp().install(Auth, { strategies: [] })
    app.get('/me', route({ auth: true }), ok).get('/open', ok)
    assert.deepEqual(statuses(app, '/me'), [UNAUTHORIZED, INTERNAL])
    assert.deepEqual(statuses(app, '/open'), [INTERNAL])
  })

  test('RateLimit declares the statuses it answers with', () => {
    const app = newApp().install(RateLimit, { max: 1, windowMs: WINDOW_MS })
    app.get('/a', ok).post('/b', ok)
    assert.deepEqual(statuses(app, '/a'), [TOO_MANY, INTERNAL])
    assert.deepEqual(statuses(app, '/b'), [TOO_MANY, INTERNAL])
  })

  test('RateLimit with methods declares 429 only on the routes of those methods', () => {
    const app = newApp().install(RateLimit, { max: 1, windowMs: WINDOW_MS, methods: ['POST'] })
    app.get('/a', ok).post('/b', ok)
    assert.deepEqual(statuses(app, '/a'), [INTERNAL])
    assert.deepEqual(statuses(app, '/b'), [TOO_MANY, INTERNAL])
  })

  test('Health declares the statuses it answers with', () => {
    const app = newApp().install(createHealth(() => ({ p99DelayMs: () => 0 })))
    app.get('/a', ok)
    assert.deepEqual(statuses(app, '/a'), [INTERNAL, UNAVAILABLE])
    assert.deepEqual(statuses(app, HealthDefaults.Liveness), [INTERNAL])
    assert.deepEqual(statuses(app, HealthDefaults.Readiness), [INTERNAL])
  })

  test('ContentNegotiation declares the statuses it answers with', () => {
    const app = newApp().install(ContentNegotiation)
    app.post('/items', route({ body: Item, response: { [OK]: Item } }), item).get('/plain', ok)
    assert.deepEqual(statuses(app, '/items'), [BAD_REQUEST, NOT_ACCEPTABLE, UNSUPPORTED_MEDIA_TYPE, INTERNAL])
    assert.deepEqual(statuses(app, '/plain'), [BAD_REQUEST, INTERNAL])
  })

  test('ContentNegotiation that ignores Accept declares no 406', () => {
    const app = newApp().install(ContentNegotiation, { accept: AcceptMode.Ignore })
    app.post('/items', route({ body: Item, response: { [OK]: Item } }), item)
    assert.deepEqual(statuses(app, '/items'), [BAD_REQUEST, UNSUPPORTED_MEDIA_TYPE, INTERNAL])
  })
})
