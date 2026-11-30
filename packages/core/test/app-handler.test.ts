import net from 'node:net'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  Kovex,
  Reply,
  HttpStatus,
  type RawHandler,
  type RawRequest,
  createLogger
} from '../src/index.ts'
import { schemaFingerprint, artifactKey, routeKey } from '../src/internal.ts'
import { Phase } from '../src/app/request/pipeline.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'
import { portOf } from '../../../test-support/values.ts'

const makeReq = (path: string, method = 'GET'): RawRequest => rawRequest({ method, target: path, headers: { host: 'localhost' } })

const makeRes = (): RecordingResponder => new RecordingResponder()

test('handler() serves a registered route without a socket', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.get('/hi', () => ({ ok: true }))
  const handler: RawHandler = app.handler()

  const req = makeReq('/hi')
  const res = makeRes()

  await handler(req, res)
  assert.equal(res.status, 200)
  assert.deepEqual(JSON.parse(String(res.body)), { ok: true })
})

test('handler() throws on missing capabilities like listen()', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.post('/requires-validation', { body: { type: 'object', properties: { name: { type: 'string' } } } }, () => 'x')

  assert.throws(() => app.handler(), /declares a body schema but nothing provides "validation"/)
})

test('configuration after handler() names both entry points', () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.get('/', () => 'x')
  app.handler()
  assert.equal(app.started, false)
  assert.throws(() => app.get('/late', () => 'x'), /after handler\(\) or listen\(\)/)
  assert.throws(() => app.post('/late', () => 'x'), /after handler\(\) or listen\(\)/)
  assert.throws(() => app.intercept('call', async (_c, n) => n()), /after handler\(\) or listen\(\)/)
  assert.throws(() => app.provide('auth'), /after handler\(\) or listen\(\)/)
  assert.throws(() => app.controllers([]), /after handler\(\) or listen\(\)/)
  assert.throws(() => app.useArtifacts({ fingerprints: {}, prepare: {} }), /after handler\(\) or listen\(\)/)
})

test('handler() returns the same function every time', () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.get('/a', () => 'a')
  assert.equal(app.handler(), app.handler())
})

test('listen() works after handler()', async () => {
  const app = new Kovex({ handleSignals: false, banner: false, logger: createLogger({ level: 'silent' }) })
  app.get('/a', () => 'a')
  app.handler()
  const { port } = await app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/a`)
    assert.equal(response.status, 200)
    assert.equal(app.started, true)
  } finally {
    await app.close()
  }
})

test('a second listen() says the app is already listening', async () => {
  const app = new Kovex({ handleSignals: false, banner: false, logger: createLogger({ level: 'silent' }) })
  app.get('/a', () => 'a')
  await app.listen(0)
  try {
    await assert.rejects(app.listen(0), /already listening/)
  } finally {
    await app.close()
  }
})

test('a failed listen() can be retried', async () => {
  const app = new Kovex({ handleSignals: false, banner: false, logger: createLogger({ level: 'silent' }) })
  app.get('/a', () => 'a')
  const blocker = net.createServer()
  await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()))
  const taken = portOf(blocker)
  try {
    await assert.rejects(app.listen(taken))
    assert.equal(app.started, false)
    const { port } = await app.listen(0)
    assert.equal((await fetch(`http://127.0.0.1:${port}/a`)).status, 200)
  } finally {
    await app.close()
    await new Promise<void>((resolve) => blocker.close(() => resolve()))
  }
})

test('close() on an app that never listened runs the close hooks once', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  let hooks = 0
  app.onShutdown(() => { hooks += 1 })
  app.handler()
  await app.close()
  await app.close()
  assert.equal(hooks, 1)
})

test('handler() with artifact mismatch throws in strict mode', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.provide('validation')
  app.get('/users/:id', { params: { type: 'object', properties: { id: { type: 'string' } } } }, () => 'x')
  const key = artifactKey(routeKey('GET', '/users/:id'), 'params')
  const differentSchema = { type: 'object', properties: {} }
  const fingerprint = schemaFingerprint(differentSchema)
  app.useArtifacts({
    fingerprints: { [key]: fingerprint },
    prepare: {}
  }, { strict: true })

  assert.throws(() => app.handler(), /has a different schema than at build time/)
})

const FIRST_CALL = 1
const SECOND_CALL = 2

test('handler() returns a function that can be called multiple times', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.get('/multi', () => ({ count: 1 }))
  const handler: RawHandler = app.handler()

  const send = async (path: string): Promise<RecordingResponder> => {
    const res = makeRes()
    await handler(makeReq(path), res)
    return res
  }

  for (const _attempt of [FIRST_CALL, SECOND_CALL]) {
    const res = await send('/multi')
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(String(res.body)), { count: 1 })
  }
  assert.equal((await send('/nonexistent')).status, 404)
})

test('handler() works with interceptors', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.intercept('call', async (_c, next) => {
    const r = await next()
    r.headers['x-test'] = 'ok'
    return r
  })
  app.get('/intercepted', () => 'hello')
  const handler: RawHandler = app.handler()

  const req = makeReq('/intercepted')
  const res = makeRes()

  await handler(req, res)
  assert.equal(res.status, 200)
  assert.equal(res.headers['x-test'], 'ok')
  assert.equal(res.body, 'hello')
})

test('handler() works with reply converters', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.get('/custom', () => ({ custom: true }))
  const handler: RawHandler = app.handler()

  const req = makeReq('/custom')
  const res = makeRes()

  await handler(req, res)
  assert.equal(res.status, 200)
  const contentType = res.headers['content-type']
  assert.ok(typeof contentType === 'string')
  assert.match(contentType, /application\/json/)
  assert.deepEqual(JSON.parse(String(res.body)), { custom: true })
})

const SERVER_NOTICES_CLOSE_MS = 50

test('a client that leaves during an async handler gets no answer and nothing crashes', async () => {
  const reported: unknown[] = []
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const answered = Promise.withResolvers<void>()
  const app = new Kovex({ handleSignals: false, banner: false, logger: createLogger({ level: 'silent' }), server: { onError: (err) => reported.push(err) } })
  app.get('/slow', async () => {
    entered.resolve()
    await release.promise
    setImmediate(answered.resolve)
    return { ok: true }
  })
  app.get('/a', () => 'a')
  const { port } = await app.listen(0, '127.0.0.1')
  try {
    const received: Buffer[] = []
    const socket = net.connect(port, '127.0.0.1', () => socket.write('GET /slow HTTP/1.1\r\nHost: x\r\n\r\n'))
    socket.on('data', (chunk: Buffer) => received.push(chunk))
    await entered.promise
    const closed = new Promise<void>((resolve) => socket.on('close', () => resolve()))
    socket.destroy()
    await closed
    await new Promise((resolve) => setTimeout(resolve, SERVER_NOTICES_CLOSE_MS))
    release.resolve()
    await answered.promise
    assert.deepEqual(received, [])
    assert.deepEqual(reported, [])
    assert.equal((await fetch(`http://127.0.0.1:${port}/a`)).status, 200)
  } finally {
    await app.close()
  }
})

test('a shared Reply returned by an interceptor carries no earlier request\'s header', async () => {
  const shared = new Reply(HttpStatus.OK, {}, 'ok')
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  let calls = 0
  app.intercept(Phase.Security, async () => shared)
  app.intercept(Phase.Monitoring, async (_c, next) => {
    const reply = await next()
    calls += 1
    reply.headers['x-call'] = String(calls)
    return reply
  })
  app.get('/any', () => 'unused')
  const handler: RawHandler = app.handler()
  const responses = [makeRes(), makeRes(), makeRes()]
  for (const res of responses) await handler(makeReq('/any'), res)
  assert.equal(responses[2]?.headers['x-call'], '3')
  assert.deepEqual(shared.headers, {})
})
