import { test } from 'node:test'
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { Kovex, HttpHeader, HttpStatus, Reply, createLogger } from '../src/index.ts'
import { inject, type InjectResponse } from '../src/testing/index.ts'
import { CookieError, CookieSigner } from '../src/plugins/cookies/index.ts'
import { MemorySessionStore, Session, SessionError, logIn, logOut, sessionOf, type SessionConfig, type SessionStore } from '../src/plugins/session/index.ts'
import { present, text } from '../../../test-support/values.ts'

const SECRET = 's'.repeat(32)
const OTHER_SECRET = 'o'.repeat(32)
const COOKIE_NAME = 'kovex.sid'
const ID_BYTES = 32
const TTL_MS = 5_000
const isString = (value: unknown): value is string => typeof value === 'string'
const ALICE = { subject: 'alice', claims: { role: 'admin' } }

class SpyStore implements SessionStore {
  readonly inner: MemorySessionStore
  gets = 0
  sets = 0
  deletes = 0

  constructor(inner: MemorySessionStore = new MemorySessionStore()) {
    this.inner = inner
  }

  get(id: string): ReturnType<SessionStore['get']> {
    this.gets += 1
    return this.inner.get(id)
  }

  set(id: string, data: Parameters<SessionStore['set']>[1], ttlMs: number): Promise<void> {
    this.sets += 1
    return this.inner.set(id, data, ttlMs)
  }

  replaceIfPresent(id: string, data: Parameters<SessionStore['set']>[1], ttlMs: number): Promise<boolean> {
    this.sets += 1
    return this.inner.replaceIfPresent(id, data, ttlMs)
  }

  moveIfPresent(oldId: string, newId: string, data: Parameters<SessionStore['set']>[1], ttlMs: number): Promise<boolean> {
    this.sets += 1
    return this.inner.moveIfPresent(oldId, newId, data, ttlMs)
  }

  delete(id: string): Promise<void> {
    this.deletes += 1
    return this.inner.delete(id)
  }
}

class RejectingStore implements SessionStore {
  get(): Promise<never> { return Promise.reject(new Error('store down')) }
  set(): Promise<never> { return Promise.reject(new Error('store down')) }
  replaceIfPresent(): Promise<never> { return Promise.reject(new Error('store down')) }
  moveIfPresent(): Promise<never> { return Promise.reject(new Error('store down')) }
  delete(): Promise<never> { return Promise.reject(new Error('store down')) }
}

function appWith(config: Partial<SessionConfig> = {}, dev = false): Kovex {
  const app = new Kovex({ handleSignals: false, dev, logger: createLogger({ level: 'silent' }) })
  app.install(Session, { secrets: [SECRET], ...config })
  app.get('/read', (ctx) => sessionOf(ctx).get('theme', isString) ?? 'none')
  app.get('/write', (ctx) => { sessionOf(ctx).set('theme', 'dark'); return 'ok' })
  app.get('/login', (ctx) => { logIn(ctx, ALICE); return 'ok' })
  app.get('/logout', (ctx) => { logOut(ctx); return 'ok' })
  app.get('/is-new', (ctx) => String(sessionOf(ctx).isNew))
  return app
}

const setCookieOf = (response: InjectResponse): string => text(response.headers[HttpHeader.SetCookie])
const pairOf = (setCookie: string): string => present(setCookie.split(';')[0])
const idOf = (pair: string): string | undefined => new CookieSigner([SECRET]).unsign(COOKIE_NAME, decodeURIComponent(pair.slice(`${COOKIE_NAME}=`.length)))
const signedPair = (id: string, secret = SECRET): string => `${COOKIE_NAME}=${encodeURIComponent(new CookieSigner([secret]).sign(COOKIE_NAME, id))}`

test('a new visitor gets no session cookie until the session is written', async () => {
  const response = await inject(appWith(), { path: '/read' })
  assert.equal(response.text(), 'none')
  assert.equal(response.headers[HttpHeader.SetCookie], undefined)
})

test('a written session sets a signed cookie with the safe defaults', async () => {
  const response = await inject(appWith(), { path: '/write' })
  assert.match(setCookieOf(response), /^kovex\.sid=[^;]+\.[^;]+; Path=\/; Max-Age=86400; HttpOnly; Secure; SameSite=Lax$/)
})

test('in development the session cookie is not Secure', async () => {
  const response = await inject(appWith({}, true), { path: '/write' })
  assert.equal(setCookieOf(response).includes('Secure'), false)
  assert.match(setCookieOf(response), /HttpOnly/)
})

test('a session id is 32 random bytes, base64url, and differs between sessions', async () => {
  const app = appWith()
  const first = idOf(pairOf(setCookieOf(await inject(app, { path: '/write' }))))
  const second = idOf(pairOf(setCookieOf(await inject(app, { path: '/write' }))))
  assert.equal(Buffer.from(present(first), 'base64url').length, ID_BYTES)
  assert.match(present(first), /^[A-Za-z0-9_-]{43}$/)
  assert.notEqual(first, second)
})

test('the next request with that cookie reads the stored value', async () => {
  const app = appWith()
  const cookie = pairOf(setCookieOf(await inject(app, { path: '/write' })))
  const response = await inject(app, { path: '/read', headers: { cookie } })
  assert.equal(response.text(), 'dark')
  assert.equal(response.headers[HttpHeader.SetCookie], undefined)
})

test('a forged session cookie starts a new session without reading the store', async () => {
  const store = new SpyStore()
  const app = appWith({ store })
  const signedByOther = await inject(app, { path: '/is-new', headers: { cookie: signedPair('some-id', OTHER_SECRET) } })
  const tampered = await inject(app, { path: '/is-new', headers: { cookie: `${COOKIE_NAME}=admin.AAAA` } })
  const unsigned = await inject(app, { path: '/is-new', headers: { cookie: `${COOKIE_NAME}=some-id` } })
  assert.deepEqual([signedByOther.text(), tampered.text(), unsigned.text()], ['true', 'true', 'true'])
  assert.equal(store.gets, 0)
})

test('a session cookie signed without its name is a new session, not an error', async () => {
  const app = appWith()
  const id = idOf(pairOf(setCookieOf(await inject(app, { path: '/write' }))))
  const oldFormat = `${id}.${createHmac('sha256', SECRET).update(present(id)).digest('base64url')}`
  const response = await inject(app, { path: '/is-new', headers: { cookie: `${COOKIE_NAME}=${encodeURIComponent(oldFormat)}` } })
  assert.equal(response.status, HttpStatus.OK)
  assert.equal(response.text(), 'true')
})

test('a signed id the store does not know is not adopted: the client cannot choose an id', async () => {
  const chosen = 'client-chosen-id'
  const response = await inject(appWith(), { path: '/write', headers: { cookie: signedPair(chosen) } })
  assert.notEqual(idOf(pairOf(setCookieOf(response))), chosen)
})

test('a session that expired in the store is treated as absent', async () => {
  let now = 0
  const store = new MemorySessionStore({ now: () => now })
  const app = appWith({ store, ttlMs: TTL_MS })
  const cookie = pairOf(setCookieOf(await inject(app, { path: '/write' })))
  now = TTL_MS
  const response = await inject(app, { path: '/read', headers: { cookie } })
  assert.equal(response.text(), 'none')
})

test('logIn issues a new session id and deletes the old one', async () => {
  const store = new MemorySessionStore()
  const app = appWith({ store })
  const before = pairOf(setCookieOf(await inject(app, { path: '/write' })))
  const oldId = present(idOf(before))
  const loggedIn = await inject(app, { path: '/login', headers: { cookie: before } })
  const newId = present(idOf(pairOf(setCookieOf(loggedIn))))
  assert.notEqual(newId, oldId)
  assert.equal(await store.get(oldId), undefined)
  assert.deepEqual((await store.get(newId))?.principal, ALICE)
})

test('logIn with a cookie whose session is gone still logs in under a new id', async () => {
  const store = new MemorySessionStore()
  const app = appWith({ store })
  const stale = pairOf(setCookieOf(await inject(app, { path: '/write' })))
  await store.delete(present(idOf(stale)))
  const loggedIn = await inject(app, { path: '/login', headers: { cookie: stale } })
  assert.deepEqual((await store.get(present(idOf(pairOf(setCookieOf(loggedIn))))))?.principal, ALICE)
})

test('the pre-login cookie no longer reaches the session after logIn', async () => {
  const app = appWith()
  const before = pairOf(setCookieOf(await inject(app, { path: '/write' })))
  await inject(app, { path: '/login', headers: { cookie: before } })
  const replay = await inject(app, { path: '/is-new', headers: { cookie: before } })
  assert.equal(replay.text(), 'true')
})

test('logOut deletes the session and clears the cookie', async () => {
  const store = new MemorySessionStore()
  const app = appWith({ store })
  const cookie = pairOf(setCookieOf(await inject(app, { path: '/login' })))
  const id = present(idOf(cookie))
  const response = await inject(app, { path: '/logout', headers: { cookie } })
  assert.match(setCookieOf(response), /^kovex\.sid=; Path=\/; Max-Age=0; HttpOnly; Secure; SameSite=Lax$/)
  assert.equal(await store.get(id), undefined)
  assert.equal((await inject(app, { path: '/is-new', headers: { cookie } })).text(), 'true')
})

test('a request that leaves the session unchanged writes nothing to the store', async () => {
  const store = new SpyStore()
  const app = appWith({ store })
  const cookie = pairOf(setCookieOf(await inject(app, { path: '/write' })))
  const setsBefore = store.sets
  const response = await inject(app, { path: '/read', headers: { cookie } })
  assert.equal(store.sets, setsBefore)
  assert.equal(response.headers[HttpHeader.SetCookie], undefined)
})

test('a changed session keeps its id and renews the cookie', async () => {
  const app = appWith()
  const cookie = pairOf(setCookieOf(await inject(app, { path: '/write' })))
  const response = await inject(app, { path: '/write', headers: { cookie } })
  assert.equal(pairOf(setCookieOf(response)), cookie)
})

test('a store that rejects makes the request a 500', async () => {
  const app = appWith({ store: new RejectingStore() })
  const read = await inject(app, { path: '/read', headers: { cookie: signedPair('some-id') } })
  const write = await inject(app, { path: '/write' })
  assert.equal(read.status, HttpStatus.InternalServerError)
  assert.equal(write.status, HttpStatus.InternalServerError)
})

test('secrets shorter than 32 bytes are refused at install', () => {
  assert.throws(() => appWith({ secrets: ['short'] }), CookieError)
})

test('a cookie option given as undefined cannot switch Secure off', async () => {
  const response = await inject(appWith({ cookie: { secure: undefined } }), { path: '/write' })
  assert.match(setCookieOf(response), /; Secure;/)
})

test('a cookie name that is not an HTTP token is refused at install', () => {
  for (const cookieName of ['bad name', 'a;b', '']) {
    assert.throws(() => appWith({ secrets: [SECRET], cookieName }), CookieError)
  }
})

test('sessionOf without the plugin throws a SessionError that names it', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  let thrown: unknown
  app.get('/', (ctx) => {
    try { sessionOf(ctx) } catch (error) { thrown = error }
    return 'ok'
  })
  await inject(app, { path: '/' })
  assert.ok(thrown instanceof SessionError)
  assert.match(thrown.message, /Session/)
})

test('a read with a guard gives undefined for a stored value that fails the guard', async () => {
  const app = appWith()
  app.get('/number', (ctx) => { sessionOf(ctx).set('theme', 7); return 'ok' })
  const cookie = pairOf(setCookieOf(await inject(app, { path: '/number' })))
  const response = await inject(app, { path: '/read', headers: { cookie } })
  assert.equal(response.text(), 'none')
})

test('a save from a request already in flight does not bring back a session that logOut deleted', async () => {
  const app = appWith()
  let release: () => void = () => undefined
  const gate = new Promise<void>((resolve) => { release = resolve })
  app.get('/slow', async (ctx) => { await gate; sessionOf(ctx).set('theme', 'late'); return 'ok' })
  app.get('/me', (ctx) => sessionOf(ctx).isNew ? 'none' : 'session')
  const cookie = pairOf(setCookieOf(await inject(app, { path: '/login' })))
  const slow = inject(app, { path: '/slow', headers: { cookie } })
  await inject(app, { path: '/logout', headers: { cookie } })
  release()
  const slowReply = await slow
  assert.match(setCookieOf(slowReply), /Max-Age=0/)
  assert.equal((await inject(app, { path: '/me', headers: { cookie } })).text(), 'none')
})

test('a regenerate without a logout gives a new id and keeps the data', async () => {
  const store = new MemorySessionStore()
  const app = appWith({ store })
  app.get('/regen', (ctx) => { sessionOf(ctx).regenerate(); return 'ok' })
  const before = pairOf(setCookieOf(await inject(app, { path: '/write' })))
  const oldId = present(idOf(before))
  const newId = present(idOf(pairOf(setCookieOf(await inject(app, { path: '/regen', headers: { cookie: before } })))))
  assert.notEqual(newId, oldId)
  assert.equal(await store.get(oldId), undefined)
  assert.deepEqual(await store.get(newId), { theme: 'dark' })
})

test('logging out then in within one request leaves the new user logged in under a new id', async () => {
  const store = new MemorySessionStore()
  const app = appWith({ store })
  const BOB = { subject: 'bob', claims: {} }
  app.get('/switch', (ctx) => { logOut(ctx); logIn(ctx, BOB); return 'ok' })
  app.get('/who', (ctx) => sessionOf(ctx).get('principal', (value): value is typeof BOB => typeof value === 'object' && value !== null)?.subject ?? 'none')
  const alice = pairOf(setCookieOf(await inject(app, { path: '/login' })))
  const switched = await inject(app, { path: '/switch', headers: { cookie: alice } })
  const bob = pairOf(setCookieOf(switched))
  assert.doesNotMatch(setCookieOf(switched), /Max-Age=0/)
  assert.notEqual(idOf(bob), idOf(alice))
  assert.equal((await inject(app, { path: '/who', headers: { cookie: bob } })).text(), 'bob')
  assert.equal((await inject(app, { path: '/who', headers: { cookie: alice } })).text(), 'none')
})

test('a shared Reply returned by a handler carries no earlier request\'s cookie', async () => {
  const shared = new Reply(HttpStatus.OK, {}, 'ok')
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(Session, { secrets: [SECRET] })
  app.get('/login', (ctx) => { logIn(ctx, ALICE); return shared })
  const first = await inject(app, { path: '/login' })
  await inject(app, { path: '/login' })
  const third = await inject(app, { path: '/login' })
  assert.equal(typeof third.headers[HttpHeader.SetCookie], 'string')
  assert.notEqual(setCookieOf(third), setCookieOf(first))
  assert.deepEqual(shared.headers, {})
})

test('a shared Reply given to ctx.reply carries no earlier request\'s cookie and is left unchanged', async () => {
  const shared = new Reply(HttpStatus.OK, {}, 'ok')
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(Session, { secrets: [SECRET] })
  app.get('/login', (ctx) => { logIn(ctx, ALICE); return ctx.reply(HttpStatus.Created, shared) })
  await inject(app, { path: '/login' })
  await inject(app, { path: '/login' })
  const third = await inject(app, { path: '/login' })
  assert.equal(typeof third.headers[HttpHeader.SetCookie], 'string')
  assert.equal(third.status, HttpStatus.Created)
  assert.equal(shared.status, HttpStatus.OK)
  assert.deepEqual(shared.headers, {})
})
