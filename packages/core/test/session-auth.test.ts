import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, HttpHeader, HttpStatus, createLogger, route } from '../src/index.ts'
import { inject } from '../src/testing/index.ts'
import { Auth } from '../src/plugins/auth/index.ts'
import { MemorySessionStore, Session, SessionError, createSessionStrategy, logIn, logOut, sessionOf, type SessionStore } from '../src/plugins/session/index.ts'
import { present, text } from '../../../test-support/values.ts'

const SECRET = 's'.repeat(32)
const ALICE = { subject: 'alice', claims: { role: 'admin', nested: { x: 1 } } }

class PausableWriteStore implements SessionStore {
  readonly #inner = new MemorySessionStore()
  #gate: Promise<void> = Promise.resolve()

  pauseWrites(): () => void {
    const { promise, resolve } = Promise.withResolvers<void>()
    this.#gate = promise
    return resolve
  }

  get(id: string): ReturnType<SessionStore['get']> { return this.#inner.get(id) }
  replaceIfPresent(id: string, data: Parameters<SessionStore['set']>[1], ttlMs: number): Promise<boolean> { return this.#inner.replaceIfPresent(id, data, ttlMs) }
  delete(id: string): Promise<void> { return this.#inner.delete(id) }

  async set(id: string, data: Parameters<SessionStore['set']>[1], ttlMs: number): Promise<void> {
    await this.#gate
    return this.#inner.set(id, data, ttlMs)
  }

  async moveIfPresent(oldId: string, newId: string, data: Parameters<SessionStore['set']>[1], ttlMs: number): Promise<boolean> {
    await this.#gate
    return this.#inner.moveIfPresent(oldId, newId, data, ttlMs)
  }
}

function appWithLogin(store: SessionStore = new MemorySessionStore()): Kovex {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(Session, { secrets: [SECRET], store })
  app.install(Auth, { strategies: [createSessionStrategy()] })
  app.get('/login', (ctx) => { logIn(ctx, ALICE); return 'ok' })
  app.get('/malformed', (ctx) => { sessionOf(ctx).set('principal', 'not a principal'); return 'ok' })
  app.get('/mutate', route({ auth: true }), (ctx) => {
    const { principal } = ctx.state
    assert.ok(typeof principal === 'object' && principal !== null && 'claims' in principal)
    assert.ok(typeof principal.claims === 'object' && principal.claims !== null)
    try {
      Object.assign(principal.claims, { role: 'root' })
    } catch {
      return 'refused'
    }
    return 'mutated'
  })
  app.get('/mutate-nested', route({ auth: true }), (ctx) => {
    const { principal } = ctx.state
    assert.ok(typeof principal === 'object' && principal !== null && 'claims' in principal)
    assert.ok(typeof principal.claims === 'object' && principal.claims !== null && 'nested' in principal.claims)
    assert.ok(typeof principal.claims.nested === 'object' && principal.claims.nested !== null)
    try {
      Object.assign(principal.claims.nested, { x: 99 })
    } catch {
    }
    sessionOf(ctx).set('other', 1)
    return 'done'
  })
  app.get('/me', route({ auth: true }), (ctx) => ({ me: ctx.state.principal }))
  return app
}

const cookieAfter = async (app: Kovex, path: string): Promise<string> =>
  present(text((await inject(app, { path })).headers[HttpHeader.SetCookie]).split(';')[0])

test('route({ auth: true }) admits a logged-in session and answers 401 without one', async () => {
  const app = appWithLogin()
  const cookie = await cookieAfter(app, '/login')
  const admitted = await inject(app, { path: '/me', headers: { cookie } })
  const refused = await inject(app, { path: '/me' })
  assert.equal(admitted.status, HttpStatus.OK)
  assert.deepEqual(admitted.json(), { me: ALICE })
  assert.equal(refused.status, HttpStatus.Unauthorized)
})

test('a session whose stored principal is malformed is not logged in', async () => {
  const app = appWithLogin()
  const cookie = await cookieAfter(app, '/malformed')
  const response = await inject(app, { path: '/me', headers: { cookie } })
  assert.equal(response.status, HttpStatus.Unauthorized)
})

const silentApp = (): Kovex => new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })

test("the session strategy's scheme is an API key in the Session plugin's default cookie", () => {
  const app = appWithLogin()
  assert.equal(createSessionStrategy().name, 'session')
  assert.deepEqual(app.securitySchemes(), { session: { type: 'apiKey', in: 'cookie', name: 'kovex.sid' } })
})

test("the session strategy's scheme names the cookie the Session plugin was given", () => {
  const app = silentApp().install(Session, { secrets: [SECRET], cookieName: 'sid' }).install(Auth, { strategies: [createSessionStrategy()] })
  assert.deepEqual(app.securitySchemes(), { session: { type: 'apiKey', in: 'cookie', name: 'sid' } })
})

test('Auth with the session strategy installed before Session is refused at install', () => {
  assert.throws(() => silentApp().install(Auth, { strategies: [createSessionStrategy()] }), SessionError)
})

test('a spread session strategy still registers the cookie scheme and still refuses install before Session', () => {
  const spread = { ...createSessionStrategy(), name: 'cookie' }
  const app = silentApp().install(Session, { secrets: [SECRET], cookieName: 'sid' }).install(Auth, { strategies: [spread] })
  assert.deepEqual(app.securitySchemes(), { cookie: { type: 'apiKey', in: 'cookie', name: 'sid' } })
  assert.throws(() => silentApp().install(Auth, { strategies: [spread] }), SessionError)
})

test('a wrapped session strategy still registers the cookie scheme and still refuses install before Session', () => {
  const inner = createSessionStrategy()
  const wrapped = { name: 'wrapped', authenticate: inner.authenticate, scheme: inner.scheme }
  const app = silentApp().install(Session, { secrets: [SECRET] }).install(Auth, { strategies: [wrapped] })
  assert.deepEqual(app.securitySchemes(), { wrapped: { type: 'apiKey', in: 'cookie', name: 'kovex.sid' } })
  assert.throws(() => silentApp().install(Auth, { strategies: [wrapped] }), SessionError)
})

test('a handler cannot change the principal held in the session', async () => {
  const app = appWithLogin()
  const cookie = await cookieAfter(app, '/login')
  const mutation = await inject(app, { path: '/mutate', headers: { cookie } })
  const afterwards = await inject(app, { path: '/me', headers: { cookie } })
  assert.equal(mutation.text(), 'refused')
  assert.deepEqual(afterwards.json(), { me: ALICE })
})

test('a handler cannot change a nested claim, so a later save does not persist it', async () => {
  const app = appWithLogin()
  const cookie = await cookieAfter(app, '/login')
  await inject(app, { path: '/mutate-nested', headers: { cookie } })
  const afterwards = await inject(app, { path: '/me', headers: { cookie } })
  assert.deepEqual(afterwards.json(), { me: ALICE })
})

test('a regenerate from a request in flight does not bring back a session that logout deleted', async () => {
  const app = appWithLogin()
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  app.get('/slow-regen', async (ctx) => { await gate; sessionOf(ctx).regenerate(); return 'ok' })
  app.get('/logout', (ctx) => { logOut(ctx); return 'ok' })
  const cookie = await cookieAfter(app, '/login')
  const slow = inject(app, { path: '/slow-regen', headers: { cookie } })
  assert.equal((await inject(app, { path: '/logout', headers: { cookie } })).status, HttpStatus.OK)
  release()
  const slowReply = await slow
  assert.match(text(slowReply.headers[HttpHeader.SetCookie]), /Max-Age=0/)
  assert.equal((await inject(app, { path: '/me', headers: { cookie } })).status, HttpStatus.Unauthorized)
})

test('a regenerate that reaches the store after logout is refused, and no cookie can show the session', async () => {
  const store = new PausableWriteStore()
  const app = appWithLogin(store)
  app.get('/regen-and-set', (ctx) => { sessionOf(ctx).regenerate(); sessionOf(ctx).set('late', true); return 'ok' })
  app.get('/logout', (ctx) => { logOut(ctx); return 'ok' })
  const cookie = await cookieAfter(app, '/login')
  const resumeWrites = store.pauseWrites()
  const slow = inject(app, { path: '/regen-and-set', headers: { cookie } })
  assert.equal((await inject(app, { path: '/logout', headers: { cookie } })).status, HttpStatus.OK)
  resumeWrites()
  const slowReply = await slow
  const setCookie = text(slowReply.headers[HttpHeader.SetCookie])
  assert.match(setCookie, /Max-Age=0/)
  assert.equal((await inject(app, { path: '/me', headers: { cookie } })).status, HttpStatus.Unauthorized)
  const issued = present(setCookie.split(';')[0])
  assert.equal((await inject(app, { path: '/me', headers: { cookie: issued } })).status, HttpStatus.Unauthorized)
})

test('a regenerate without a logout keeps the login under a new id and the old id stops working', async () => {
  const app = appWithLogin()
  app.get('/regen', (ctx) => { sessionOf(ctx).regenerate(); return 'ok' })
  const cookie = await cookieAfter(app, '/login')
  const renewed = present(text((await inject(app, { path: '/regen', headers: { cookie } })).headers[HttpHeader.SetCookie]).split(';')[0])
  assert.notEqual(renewed, cookie)
  assert.deepEqual((await inject(app, { path: '/me', headers: { cookie: renewed } })).json(), { me: ALICE })
  assert.equal((await inject(app, { path: '/me', headers: { cookie } })).status, HttpStatus.Unauthorized)
})
