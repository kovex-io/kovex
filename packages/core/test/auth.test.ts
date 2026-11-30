import { test, mock } from 'node:test'
import assert from 'node:assert/strict'
import crypto, { createHmac } from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { Kovex } from '../src/app/app.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { Ctx } from '../src/context/ctx.ts'
import { createJwtStrategy } from '../src/plugins/auth/jwt.ts'
import { route } from '../src/routing/spec.ts'
import { Auth, createApiKeyStrategy, type Principal } from '../src/plugins/auth/auth.ts'
import { RateLimit } from '../src/plugins/rate-limit/rate-limit.ts'
import { present, record } from '../../../test-support/values.ts'

const KEY = 'key-for-alice-0123456789'
const ALICE: Principal = { subject: 'alice', claims: { plan: 'pro' } }
const SENTINEL = 'sentinel-secret-9f3a'
const API_KEY_HEADER = 'x-api-key'

async function withServer(run: (base: string) => Promise<void>): Promise<void> {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(Auth, { strategies: [createApiKeyStrategy(new Map([[KEY, ALICE]]))] })
  app.get('/private', route({ auth: true }), (ctx) => ({ me: ctx.state.principal }))
  app.get('/public', () => 'open')
  const { port } = await app.listen(0)
  try {
    await run(`http://127.0.0.1:${port}`)
  } finally {
    await app.close()
  }
}

test('a protected route answers 401 problem+json with a Bearer challenge when no credential is sent', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/private`)
    assert.equal(r.status, 401)
    assert.match(r.headers.get('content-type') ?? '', /application\/problem\+json/)
    assert.equal(r.headers.get('www-authenticate'), 'Bearer')
  })
})

test('a wrong key is 401 and the response never echoes it', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/private`, { headers: { [API_KEY_HEADER]: 'wrong-key-value' } })
    assert.equal(r.status, 401)
    assert.ok(!(await r.text()).includes('wrong-key-value'))
  })
})

test('a valid key reaches the handler with the principal on ctx.state', async () => {
  await withServer(async (base) => {
    const r = await fetch(`${base}/private`, { headers: { [API_KEY_HEADER]: KEY } })
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { me: ALICE })
  })
})

test('an unprotected route needs no credential', async () => {
  await withServer(async (base) => {
    assert.equal((await fetch(`${base}/public`)).status, 200)
  })
})

test('a strategy that throws counts as no principal, not a 500', async () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(Auth, { strategies: [{ name: 'broken', authenticate: () => Promise.reject(new Error('secret detail')) }] })
  app.get('/private', route({ auth: true }), () => 'x')
  const { port } = await app.listen(0)
  try {
    const r = await fetch(`http://127.0.0.1:${port}/private`)
    assert.equal(r.status, 401)
    assert.ok(!(await r.text()).includes('secret detail'))
  } finally {
    await app.close()
  }
})

test('api keys are compared with timingSafeEqual on equal-length buffers', async () => {
  const lengths: [number, number][] = []
  const original = crypto.timingSafeEqual
  mock.method(crypto, 'timingSafeEqual', (a: NodeJS.ArrayBufferView, b: NodeJS.ArrayBufferView) => {
    lengths.push([a.byteLength, b.byteLength])
    return original(a, b)
  })
  syncBuiltinESMExports()
  try {
    const strategy = createApiKeyStrategy(new Map([[KEY, ALICE], ['another', ALICE]]))
    const headers = Object.assign(Object.create(null), { [API_KEY_HEADER]: 'short' })
    const raw = { method: 'GET', target: '/', version: 1 as const, headers, keepAlive: true, expectContinue: false,
      hasBody: false, body: Buffer.alloc(0), remoteAddress: undefined }
    assert.equal(await strategy.authenticate(new Ctx(raw, Object.create(null), createLogger({ level: 'silent' }))), undefined)
    assert.equal(lengths.length, 2, 'every configured key is compared, with no early exit')
    assert.ok(lengths.every(([a, b]) => a === b))
  } finally {
    mock.restoreAll()
    syncBuiltinESMExports()
  }
})

test('a strategy failure is logged with its name and error class only, never the message', async () => {
  const lines: string[] = []
  const logger = createLogger({ level: 'debug', format: 'json', write: (line) => { lines.push(line) } })
  const app = new Kovex({ logger, dev: true, handleSignals: false })
  class VaultError extends Error {}
  app.install(Auth, { strategies: [{ name: 'vault', authenticate: () => Promise.reject(new VaultError(`token ${SENTINEL}`)) }] })
  app.get('/private', route({ auth: true }), () => 'x')
  const { port } = await app.listen(0)
  try {
    assert.equal((await fetch(`http://127.0.0.1:${port}/private`, { headers: { authorization: `Bearer ${SENTINEL}` } })).status, 401)
  } finally {
    await app.close()
  }
  const failure = present(lines.map((line) => record(JSON.parse(line))).find((r) => r.msg === 'auth strategy failed'))
  assert.equal(failure.strategy, 'vault')
  assert.equal(failure.error, 'VaultError')
  assert.ok(!lines.join('\n').includes(SENTINEL))
})

async function authenticateWithKey(claims: Principal['claims']): Promise<Principal | undefined> {
  const strategy = createApiKeyStrategy(new Map([[KEY, { subject: 'bob', claims }]]))
  const headers = Object.assign(Object.create(null), { [API_KEY_HEADER]: KEY })
  const raw = { method: 'GET', target: '/', version: 1 as const, headers, keepAlive: true, expectContinue: false,
    hasBody: false, body: Buffer.alloc(0), remoteAddress: undefined }
  return strategy.authenticate(new Ctx(raw, Object.create(null), createLogger({ level: 'silent' })))
}

test('the api-key principal is frozen', async () => {
  const principal = await authenticateWithKey({})
  assert.ok(principal && Object.isFrozen(principal) && Object.isFrozen(principal.claims))
})

test('api-key claims holding a Buffer or a Uint8Array install and authenticate', async () => {
  const principal = await authenticateWithKey({ salt: Buffer.from('abc'), bytes: new Uint8Array([1, 2]) })
  assert.deepEqual(principal?.claims.salt, new Uint8Array(Buffer.from('abc')))
  assert.deepEqual(principal?.claims.bytes, new Uint8Array([1, 2]))
})

test('api-key claims that refer to themselves install and authenticate, and are frozen', async () => {
  const claims: Record<string, unknown> = { role: 'admin' }
  claims.self = claims
  const principal = await authenticateWithKey(claims)
  assert.equal(principal?.claims.role, 'admin')
  assert.ok(Object.isFrozen(principal?.claims.self))
})

test('a handler that changes a Buffer, a Uint8Array or a Map claim does not change it for the next request', async () => {
  const claims = { salt: Buffer.from('abc'), bytes: new Uint8Array([1, 2]), m: new Map([['x', 1]]) }
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(Auth, { strategies: [createApiKeyStrategy(new Map([[KEY, { subject: 'bob', claims }]]))] })
  const held = (ctx: Ctx): { salt: Uint8Array; bytes: Uint8Array; m: Map<string, number> } => {
    const { salt, bytes, m } = record(record(ctx.state.principal).claims)
    assert.ok(salt instanceof Uint8Array && bytes instanceof Uint8Array && m instanceof Map)
    return { salt, bytes, m }
  }
  app.get('/mutate', route({ auth: true }), (ctx) => {
    const own = held(ctx)
    for (const change of [() => { own.salt[0] = 0x7a }, () => { own.bytes[0] = 9 }, () => own.m.set('x', 666)]) {
      try { change() } catch { /* a frozen claim may refuse */ }
    }
    return 'done'
  })
  app.get('/show', route({ auth: true }), (ctx) => {
    const own = held(ctx)
    return { salt: Buffer.from(own.salt).toString(), bytes: [...own.bytes], x: own.m.get('x') }
  })
  const { port } = await app.listen(0)
  try {
    const headers = { [API_KEY_HEADER]: KEY }
    await fetch(`http://127.0.0.1:${port}/mutate`, { headers })
    const shown = await fetch(`http://127.0.0.1:${port}/show`, { headers })
    assert.deepEqual(await shown.json(), { salt: 'abc', bytes: [1, 2], x: 1 })
  } finally {
    await app.close()
  }
})

const JWT_SECRET = 'jwt-secret-that-is-at-least-32-bytes!'
const jwtNow = Math.floor(Date.now() / 1000)
const part = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')

function jwtFor(claims: Record<string, unknown>): string {
  const input = `${part({ alg: 'HS256' })}.${part(claims)}`
  return `${input}.${createHmac('sha256', JWT_SECRET).update(input).digest('base64url')}`
}

test('a JWT strategy over HTTP: a valid bearer token gets 200 with the principal, a tampered one 401', async () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(Auth, { strategies: [createJwtStrategy({ algorithms: ['HS256'], key: JWT_SECRET })] })
  app.get('/private', route({ auth: true }), (ctx) => ({ me: ctx.state.principal }))
  const { port } = await app.listen(0)
  try {
    const good = jwtFor({ sub: 'carol', exp: jwtNow + 60 })
    const ok = await fetch(`http://127.0.0.1:${port}/private`, { headers: { authorization: `Bearer ${good}` } })
    assert.equal(ok.status, 200)
    assert.deepEqual(await ok.json(), { me: { subject: 'carol', claims: { sub: 'carol', exp: jwtNow + 60 } } })
    const [h, , sig] = good.split('.')
    const forged = `${h}.${part({ sub: 'root', exp: jwtNow + 60 })}.${sig}`
    const bad = await fetch(`http://127.0.0.1:${port}/private`, { headers: { authorization: `Bearer ${forged}` } })
    assert.equal(bad.status, 401)
  } finally {
    await app.close()
  }
})

test('the built-in strategies describe their scheme', () => {
  assert.deepEqual(createApiKeyStrategy(new Map()).scheme, { type: 'apiKey', in: 'header', name: 'x-api-key' })
  const jwt = createJwtStrategy({ key: 'a-secret-of-at-least-32-characters!!', algorithms: ['HS256'] })
  assert.deepEqual(jwt.scheme, { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
})

test('Auth registers the scheme of each strategy under the strategy name', () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }) })
  app.install(Auth, { strategies: [createApiKeyStrategy(new Map()), { name: 'custom', authenticate: () => Promise.resolve(undefined) }] })
  assert.deepEqual(app.securitySchemes(), { 'api-key': { type: 'apiKey', in: 'header', name: 'x-api-key' } })
})

test('registering one name with two different schemes throws', () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }) })
  app.registerSecurityScheme('key', { type: 'apiKey', in: 'header', name: 'x-api-key' })
  app.registerSecurityScheme('key', { type: 'apiKey', in: 'header', name: 'x-api-key' })
  assert.throws(() => app.registerSecurityScheme('key', { type: 'http', scheme: 'bearer' }), /"key"/)
})

test('a security scheme cannot be registered once the app is frozen', () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }) })
  app.handler()
  assert.throws(() => app.registerSecurityScheme('key', { type: 'http', scheme: 'bearer' }))
})

const FAILED_CREDENTIAL_LIMIT = 2

test('RateLimit installed before Auth limits failed credentials', async () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(RateLimit, { max: FAILED_CREDENTIAL_LIMIT, windowMs: 60_000 })
  app.install(Auth, { strategies: [createApiKeyStrategy(new Map([[KEY, ALICE]]))] })
  app.get('/private', route({ auth: true }), () => 'secret')
  const { port } = await app.listen(0)
  try {
    const statuses: number[] = []
    for (const wrongKey of ['wrong-1', 'wrong-2', 'wrong-3']) {
      statuses.push((await fetch(`http://127.0.0.1:${port}/private`, { headers: { [API_KEY_HEADER]: wrongKey } })).status)
    }
    assert.deepEqual(statuses, [401, 401, 429])
  } finally {
    await app.close()
  }
})
