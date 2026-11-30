import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { Cors, CorsConfigError, type CorsConfig, type CorsOrigin } from '../src/plugins/cors/cors.ts'
import { Reply } from '../src/context/reply.ts'

const ALLOWED = 'https://app.example.com'
const OTHER = 'https://evil.example.com'
const MAX_AGE = 600

async function start(config: CorsConfig) {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(Cors, config)
  app.get('/ok', () => 'fine')
  const { port } = await app.listen(0)
  const send = (method: string, headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${port}/ok`, { method, headers })
  return { send, stop: () => app.close() }
}

const originCases: ReadonlyArray<[name: string, origin: CorsOrigin]> = [
  ['string', ALLOWED],
  ['list', [ALLOWED, 'https://other.example.com']],
  ['predicate', (o: string) => o === ALLOWED]
]

for (const [name, origin] of originCases) {
  test(`allowed origin by ${name} is echoed with Vary`, async () => {
    const s = await start({ origin })
    const r = await s.send('GET', { origin: ALLOWED })
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('access-control-allow-origin'), ALLOWED)
    assert.match(r.headers.get('vary') ?? '', /Origin/i)
    await s.stop()
  })

  test(`disallowed origin by ${name} gets no CORS headers`, async () => {
    const s = await start({ origin })
    const r = await s.send('GET', { origin: OTHER })
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('access-control-allow-origin'), null)
    await s.stop()
  })
}

test('wildcard without credentials sends * and no Vary', async () => {
  const s = await start({ origin: '*' })
  const r = await s.send('GET', { origin: ALLOWED })
  assert.equal(r.headers.get('access-control-allow-origin'), '*')
  assert.equal(r.headers.get('vary'), null)
  await s.stop()
})

test('Vary: Origin is present when no CORS headers are added', async () => {
  const s = await start({ origin: ALLOWED })
  try {
    const requests: Array<Record<string, string>> = [{}, { origin: OTHER }]
    for (const headers of requests) {
      const r = await s.send('GET', headers)
      assert.equal(r.headers.get('access-control-allow-origin'), null)
      assert.match(r.headers.get('vary') ?? '', /Origin/i)
    }
  } finally {
    await s.stop()
  }
})

test('reflected preflight headers vary on the request headers, without duplicating Origin', async () => {
  const s = await start({ origin: ALLOWED })
  try {
    const r = await s.send('OPTIONS', {
      origin: ALLOWED, 'access-control-request-method': 'PUT', 'access-control-request-headers': 'x-custom'
    })
    assert.equal(r.headers.get('access-control-allow-headers'), 'x-custom')
    assert.equal(r.headers.get('vary'), 'Origin, Access-Control-Request-Headers')
  } finally {
    await s.stop()
  }
})

test('credentials are announced when enabled', async () => {
  const s = await start({ origin: ALLOWED, credentials: true, exposedHeaders: ['x-request-id'] })
  const r = await s.send('GET', { origin: ALLOWED })
  assert.equal(r.headers.get('access-control-allow-credentials'), 'true')
  assert.equal(r.headers.get('access-control-expose-headers'), 'x-request-id')
  await s.stop()
})

test('a request without Origin gets no CORS headers', async () => {
  const s = await start({ origin: ALLOWED })
  const r = await s.send('GET', {})
  assert.equal(r.headers.get('access-control-allow-origin'), null)
  await s.stop()
})

test('preflight answers 204 with methods, headers and max-age, before routing', async () => {
  const s = await start({ origin: ALLOWED, methods: ['GET', 'PUT'], allowedHeaders: ['content-type'], maxAgeSeconds: MAX_AGE })
  const r = await s.send('OPTIONS', { origin: ALLOWED, 'access-control-request-method': 'PUT' })
  assert.equal(r.status, 204)
  assert.equal(r.headers.get('access-control-allow-origin'), ALLOWED)
  assert.equal(r.headers.get('access-control-allow-methods'), 'GET, PUT')
  assert.equal(r.headers.get('access-control-allow-headers'), 'content-type')
  assert.equal(r.headers.get('access-control-max-age'), String(MAX_AGE))
  assert.match(r.headers.get('vary') ?? '', /Origin/i)
  await s.stop()
})

test('preflight from a disallowed origin is not answered by Cors', async () => {
  const s = await start({ origin: ALLOWED })
  const r = await s.send('OPTIONS', { origin: OTHER, 'access-control-request-method': 'PUT' })
  assert.equal(r.headers.get('access-control-allow-origin'), null)
  assert.notEqual(r.status, 204)
  await s.stop()
})

test('credentials with a wildcard origin fails at install', () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  assert.throws(() => app.install(Cors, { origin: '*', credentials: true }), CorsConfigError)
})

test('a route that sets Vary: * keeps it, with no Origin appended', async () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(Cors, { origin: ALLOWED })
  app.get('/star', () => new Reply(200, { vary: '*' }, 'x'))
  const { port } = await app.listen(0)
  try {
    const r = await fetch(`http://127.0.0.1:${port}/star`, { headers: { origin: ALLOWED } })
    assert.equal(r.headers.get('vary'), '*')
  } finally {
    await app.close()
  }
})

test('a route Vary list without spaces is kept as the route wrote it, with Origin already present', async () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(Cors, { origin: ALLOWED })
  app.get('/unspaced', () => new Reply(200, { vary: 'Accept-Language,Origin' }, 'x'))
  const { port } = await app.listen(0)
  try {
    const r = await fetch(`http://127.0.0.1:${port}/unspaced`, { headers: { origin: ALLOWED } })
    assert.equal(r.headers.get('vary'), 'Accept-Language,Origin')
  } finally {
    await app.close()
  }
})
