import { get as httpGet, type IncomingMessage } from 'node:http'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, HttpError, HttpHeader, HttpStatus, Reply, createLogger, type KovexOptions, type Plugin, type RawHandler, type ReplyConverter, type Transport, type TransportFactory } from '../src/index.ts'
import { first, present, jsonOf, record, ofWrongType } from '../../../test-support/values.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'
import { Type } from 'typebox'
import { route } from '../src/routing/spec.ts'
import type { Ctx } from '../src/context/ctx.ts'
import { PHASE_SEQUENCE, type Interceptor } from '../src/app/request/pipeline.ts'

async function start(configure: (app: Kovex) => void, opts: ConstructorParameters<typeof Kovex>[0] = {}) {
  const lines: Record<string, unknown>[] = []
  const logger = createLogger({ format: 'json', write: (l) => lines.push(record(JSON.parse(l))) })
  const app = new Kovex({ logger, dev: false, handleSignals: false, ...opts })
  configure(app)
  const { port } = await app.listen(0)
  return { app, lines, url: `http://127.0.0.1:${port}`, stop: () => app.close() }
}

test('GET route returns json', async () => {
  const s = await start((a) => a.get('/hi', () => ({ ok: true })))
  const r = await fetch(s.url + '/hi')
  assert.equal(r.status, 200)
  assert.match(present(r.headers.get('content-type')), /application\/json/)
  assert.deepEqual(await r.json(), { ok: true })
  await s.stop()
})

test('params and query reach ctx', async () => {
  const s = await start((a) => a.get('/u/:id', (c) => ({ id: c.params.id, q: { ...c.query } })))
  const r = await fetch(s.url + '/u/a%2Fb?x=1&x=2')
  assert.deepEqual(await r.json(), { id: 'a/b', q: { x: ['1', '2'] } })
  await s.stop()
})

test('404 and 405 are problem+json; HEAD is served from GET', async () => {
  const s = await start((a) => { a.get('/a', () => 'hello'); a.post('/a', () => 'x') })
  const nf = await fetch(s.url + '/nope')
  assert.equal(nf.status, 404)
  assert.match(present(nf.headers.get('content-type')), /problem\+json/)
  const na = await fetch(s.url + '/a', { method: 'DELETE' })
  assert.equal(na.status, 405)
  assert.equal(na.headers.get('allow'), 'GET, HEAD, POST')
  const h = await fetch(s.url + '/a', { method: 'HEAD' })
  assert.equal(h.status, 200)
  assert.equal(h.headers.get('content-length'), '5')
  assert.equal(await h.text(), '')
  await s.stop()
})

test('malformed percent-encoding in the path is a 404, not a crash', async () => {
  const s = await start((a) => a.get('/x/:v', () => 'ok'))
  const r = await fetch(s.url + '/x/%E0%A4%A')
  assert.equal(r.status, 404)
  await s.stop()
})

test('handler errors: opaque 500 in production, detailed in dev, HttpError keeps its status', async () => {
  const route = (a: Kovex) => {
    a.get('/boom', () => { throw new Error('secret-detail') })
    a.get('/teapot', () => { throw new HttpError(418, 'short and stout') })
    a.get('/reject', async () => { throw new Error('async-secret') })
  }
  const prod = await start(route)
  const b = await fetch(prod.url + '/boom')
  assert.equal(b.status, 500)
  assert.doesNotMatch(await b.text(), /secret-detail/)
  assert.equal((await fetch(prod.url + '/reject')).status, 500)
  const t = await fetch(prod.url + '/teapot')
  assert.equal(t.status, 418)
  assert.equal((await jsonOf(t)).detail, 'short and stout')
  await prod.stop()
  const dev = await start(route, { dev: true })
  assert.match(await (await fetch(dev.url + '/boom')).text(), /secret-detail/)
  await dev.stop()
})

test('interceptors run in phase order regardless of install order', async () => {
  const order: string[] = []
  const s = await start((a) => {
    a.intercept('call', async (_c, next) => { order.push('call'); return next() })
    a.intercept('security', async (_c, next) => { order.push('security'); return next() })
    a.intercept('setup', async (_c, next) => { order.push('setup'); return next() })
    a.intercept('monitoring', async (_c, next) => { order.push('monitoring'); return next() })
    a.get('/', () => { order.push('handler'); return 'x' })
  })
  await fetch(s.url + '/')
  assert.deepEqual(order, ['setup', 'monitoring', 'security', 'call', 'handler'])
  await s.stop()
})

test('an interceptor can short-circuit and can modify the reply', async () => {
  let ran = false
  const s = await start((a) => {
    a.intercept('security', async (c, next) => (c.headers['authorization'] ? next() : c.reply(401, { error: 'no' })))
    a.intercept('monitoring', async (_c, next) => { const r = await next(); r.headers['x-timing'] = '1'; return r })
    a.get('/p', () => { ran = true; return 'ok' })
  })
  const denied = await fetch(s.url + '/p')
  assert.equal(denied.status, 401)
  assert.equal(denied.headers.get('x-timing'), '1')
  assert.equal(ran, false)
  assert.equal((await fetch(s.url + '/p', { headers: { authorization: 'x' } })).status, 200)
  await s.stop()
})

test('an interceptor that throws produces a problem response', async () => {
  const s = await start((a) => {
    a.intercept('security', async () => { throw new HttpError(403, 'nope') })
    a.get('/', () => 'x')
  })
  const r = await fetch(s.url + '/')
  assert.equal(r.status, 403)
  await s.stop()
})

test('install applies a plugin; duplicate names throw', async () => {
  const plugin: Plugin<{ greeting: string }> = {
    name: 'greeter',
    install(app, cfg) {
      app.get('/greet', () => cfg.greeting)
      app.intercept('monitoring', async (_c, next) => { const r = await next(); r.headers['x-plugin'] = 'on'; return r })
    }
  }
  const s = await start((a) => a.install(plugin, { greeting: 'hey' }))
  const r = await fetch(s.url + '/greet')
  assert.equal(await r.text(), 'hey')
  assert.equal(r.headers.get('x-plugin'), 'on')
  await s.stop()
  const app = new Kovex({ handleSignals: false })
  app.install(plugin, { greeting: 'a' })
  assert.throws(() => app.install(plugin, { greeting: 'b' }), /Plugin already installed: greeter/)
})

test('request id is echoed and logged; one access log line per request', async () => {
  const s = await start((a) => a.get('/', () => 'x'), { logRequests: true })
  const r = await fetch(s.url + '/', { headers: { 'x-request-id': 'req-1' } })
  assert.equal(r.headers.get('x-request-id'), 'req-1')
  const access = s.lines.filter((l) => l.msg === 'request')
  assert.equal(access.length, 1)
  assert.equal(first(access).method, 'GET'); assert.equal(first(access).path, '/')
  assert.equal(first(access).status, 200); assert.equal(first(access).id, 'req-1')
  assert.equal(typeof first(access).ms, 'number')
  await s.stop()
})

test('routes() lists registered routes with meta', () => {
  const app = new Kovex({ handleSignals: false })
  app.get('/a', { summary: 'A' }, () => 1).post('/b/:id', () => 2)
  assert.deepEqual(app.routes(), [
    { method: 'GET', pattern: '/a', meta: { summary: 'A' } },
    { method: 'POST', pattern: '/b/:id', meta: {} }
  ])
})

test('registering after listen() throws', async () => {
  const s = await start((a) => a.get('/', () => 'x'))
  assert.throws(() => s.app.get('/late', () => 'x'), /after handler\(\) or listen\(\)/)
  assert.throws(() => s.app.intercept('call', async (_c, n) => n()), /after handler\(\) or listen\(\)/)
  await s.stop()
})

test('dev mode is opt-in: off unless dev:true or NODE_ENV=development', () => {
  const prev = process.env.NODE_ENV
  try {
    delete process.env.NODE_ENV
    assert.equal(new Kovex({ handleSignals: false }).dev, false)
    process.env.NODE_ENV = 'production'
    assert.equal(new Kovex({ handleSignals: false }).dev, false)
    process.env.NODE_ENV = 'development'
    assert.equal(new Kovex({ handleSignals: false }).dev, true)
    process.env.NODE_ENV = 'production'
    assert.equal(new Kovex({ handleSignals: false, dev: true }).dev, true)
  } finally {
    if (prev === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = prev
  }
})

test('an interceptor that returns a non-Reply yields a logged problem+json 500', async () => {
  const s = await start((a) => {
    a.intercept('security', ofWrongType<Interceptor>(async () => undefined))
    a.get('/noreturn', () => 'x')
  })
  const r = await fetch(s.url + '/noreturn')
  assert.equal(r.status, 500)
  assert.match(present(r.headers.get('content-type')), /problem\+json/)
  assert.ok(s.lines.some((l) => l.level === 'error'), 'error was logged')
  await s.stop()
})

test('access log records the status actually sent when the reply is unsendable', async () => {
  const s = await start((a) => a.get('/bad', (c) => c.reply(200, 'x', { 'x-bad': 'a\r\nSet-Cookie: pwn=1' })), { logRequests: true })
  const r = await fetch(s.url + '/bad')
  assert.equal(r.status, 500)
  assert.equal(r.headers.get('set-cookie'), null)
  const access = s.lines.filter((l) => l.msg === 'request')
  assert.equal(first(access).status, 500)
  await s.stop()
})

test('ctx.path is canonical (matches what the router matched) and ctx.route exposes the matched route', async () => {
  const seen: Pick<Ctx, 'path' | 'route'>[] = []
  const s = await start((a) => {
    a.intercept('security', async (c, next) => { seen.push({ path: c.path, route: c.route }); return next() })
    a.route('GET', '/admin', () => 'ok', { role: 'admin' })
  })
  await fetch(s.url + '/admin/')
  await fetch(s.url + '/nope')
  assert.equal(first(seen).path, '/admin')
  assert.deepEqual(first(seen).route, { method: 'GET', pattern: '/admin', meta: { role: 'admin' } })
  assert.equal(present(seen[1]).route, undefined)
  await s.stop()
})

test('Kovex runs on an injected Transport and closes it exactly once', async () => {
  let handler: RawHandler | undefined
  let listens = 0
  let closes = 0
  const factory: TransportFactory = (h) => {
    handler = h
    const t: Transport = {
      listen: async () => { listens++; return { port: 4321, address: '127.0.0.1' } },
      close: async () => { closes++ }
    }
    return t
  }
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false, transport: factory })
  app.get('/hi', () => 'hello')
  const addr = await app.listen(0)
  assert.deepEqual(addr, { port: 4321, host: '127.0.0.1' })
  assert.equal(listens, 1)
  const responder = new RecordingResponder()
  await present(handler)(rawRequest({ method: 'GET', target: '/hi', headers: { host: 'x' } }), responder)
  assert.deepEqual([responder.status, responder.body], [200, 'hello'])
  await Promise.all([app.close(), app.close()])
  assert.equal(closes, 1)
})

test('custom reply converters apply to handler results and ctx.reply()', async () => {
  class Money { cents: number; constructor(c: number) { this.cents = c } }
  const money: ReplyConverter = (v) => (v instanceof Money ? new Reply(200, { 'content-type': 'application/vnd.money' }, String(v.cents)) : undefined)
  const s = await start((a) => {
    a.get('/m', () => new Money(5))
    a.get('/r', (c) => c.reply(201, new Money(7)))
  }, { replyConverters: [money] })
  const a = await fetch(s.url + '/m')
  assert.equal(a.headers.get('content-type'), 'application/vnd.money')
  assert.equal(await a.text(), '5')
  const b = await fetch(s.url + '/r')
  assert.equal(b.status, 201)
  assert.equal(b.headers.get('content-type'), 'application/vnd.money')
  await s.stop()
})

test('a greedy custom converter cannot hijack Replies returned by handlers or ctx.reply()', async () => {
  const greedy: ReplyConverter = (v) => (typeof v === 'object' && v !== null ? new Reply(200, { 'x-greedy': '1' }, 'HIJACKED') : undefined)
  const s = await start((a) => {
    a.get('/r', (c) => c.reply(201, 'text'))
    a.get('/j', (c) => c.json({ a: 1 }, 202))
  }, { replyConverters: [greedy] })
  const r = await fetch(s.url + '/r')
  assert.equal(r.status, 201)
  assert.equal(await r.text(), 'text')
  assert.equal(r.headers.get('x-greedy'), null)
  const j = await fetch(s.url + '/j')
  assert.equal(j.status, 202) // body {a:1} is a plain object, so the custom converter may format it; the status survives
  await s.stop()
})

test('started is false before listen and true after', async () => {
  const logger = createLogger({ level: 'silent' })
  const app = new Kovex({ logger, handleSignals: false })
  assert.equal(app.started, false)
  await app.listen(0)
  assert.equal(app.started, true)
  await app.close()
})

test('onShutdown listeners run once, in order, before the transport closes', async () => {
  const order: string[] = []
  const factory: TransportFactory = () => ({
    listen: async () => ({ port: 4321, address: '127.0.0.1' }),
    close: async () => { order.push('transport') }
  })
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false, banner: false, transport: factory })
  app.onShutdown(() => order.push('first'))
  app.onShutdown(() => order.push('second'))
  await app.listen(0)
  await app.close()
  await app.close()
  assert.deepEqual(order, ['first', 'second', 'transport'])
})

test('a throwing onShutdown listener does not stop the others or the transport close', async () => {
  const order: string[] = []
  const factory: TransportFactory = () => ({
    listen: async () => ({ port: 4321, address: '127.0.0.1' }),
    close: async () => { order.push('transport') }
  })
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false, banner: false, transport: factory })
  app.onShutdown(() => { throw new Error('boom') })
  app.onShutdown(() => order.push('second'))
  await app.listen(0)
  await app.close()
  assert.deepEqual(order, ['second', 'transport'])
})

// Options a JavaScript caller can still pass; the type forbids them, which is why they are tested.
const quietOptions = { logger: createLogger({ level: 'silent' }), handleSignals: false, banner: false }

test('an own-stack-only limit on the default transport is refused', () => {
  const server: unknown = { limits: { maxUriBytes: 20 } }
  assert.throws(() => new Kovex(ofWrongType<KovexOptions>({ ...quietOptions, server })), /server option "limits.maxUriBytes" is not supported/)
})

test('maxPipelined on the default transport is refused', () => {
  const server: unknown = { maxPipelined: 4 }
  assert.throws(() => new Kovex(ofWrongType<KovexOptions>({ ...quietOptions, server })), /server option "maxPipelined" is not supported/)
})

test('supported limits reach the default transport', async () => {
  const app = new Kovex({ ...quietOptions, server: { limits: { maxBodyBytes: 4 } } })
  app.post('/echo', (ctx) => ({ size: ctx.rawBody.length }))
  const { port } = await app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/echo`, { method: 'POST', body: '0123456789' })
    assert.equal(response.status, 413)
  } finally {
    await app.close()
  }
})

test('a route registered with a lower-case method is served and reports the method in upper case', async () => {
  const s = await start((a) => { a.route('get', '/m', (ctx) => present(ctx.route).method) })
  const r = await fetch(s.url + '/m')
  assert.equal(r.status, 200)
  assert.equal(await r.text(), 'GET')
  assert.deepEqual(s.app.routes().map((route) => route.method), ['GET'])
  await s.stop()
})

test('a method that is not an HTTP token is refused by name', () => {
  const app = new Kovex({ handleSignals: false })
  assert.throws(() => app.route('GE T', '/m', () => 'x'), { name: 'TypeError', message: 'Invalid HTTP method: "GE T"' })
})

test('a method the framework does not list is still accepted when it is a token', () => {
  const app = new Kovex({ handleSignals: false })
  app.route('PURGE', '/cache', () => 'x')
  assert.deepEqual(app.routes().map((route) => route.method), ['PURGE'])
})

// An untyped caller reaches intercept with values the signature forbids.
const interceptOf = (app: Kovex): ((phase: string, fn: unknown) => void) =>
  (phase, fn) => { Reflect.apply(app.intercept, app, [phase, fn]) }

test('an unknown interceptor phase is refused by name', () => {
  const intercept = interceptOf(new Kovex({ handleSignals: false }))
  assert.throws(() => intercept('beforeEverything', () => {}), { name: 'TypeError', message: /Unknown interceptor phase: "beforeEverything"/ })
})

test('an interceptor that is not a function is refused', () => {
  const intercept = interceptOf(new Kovex({ handleSignals: false }))
  assert.throws(() => intercept(first(PHASE_SEQUENCE), 'nope'), { name: 'TypeError', message: /is not a function/ })
})

test('a params schema key that is not in the path is refused for a verb route', () => {
  const app = new Kovex({ dev: false })
  assert.throws(() => app.get('/users/:id', route({ params: Type.Object({ userId: Type.String() }) }), () => 'x'), /userId/)
})

test('a params schema that keys the wildcard as * is refused with the accepted key named', () => {
  const app = new Kovex({ dev: false })
  assert.throws(() => app.get('/files/*', route({ params: Type.Object({ '*': Type.String() }) }), () => 'x'),
    { message: 'GET /files/*: params schema declares "*", which is not a parameter of /files/* (parameters: wildcard)' })
})

test('a params schema key that is neither a parameter nor the wildcard is refused', () => {
  const app = new Kovex({ dev: false })
  assert.throws(() => app.get('/u/:id/*', route({ params: Type.Object({ name: Type.String() }) }), () => 'x'),
    { message: 'GET /u/:id/*: params schema declares "name", which is not a parameter of /u/:id/* (parameters: id, wildcard)' })
})

test('a handler\'s Content-Type in any case replaces the default, on the wire', async () => {
  const s = await start((a) => {
    a.get('/ctx', (c) => c.reply(HttpStatus.OK, { a: 1 }, { 'Content-Type': 'application/vnd.test+json' }))
    a.get('/new', () => new Reply(HttpStatus.OK, { 'Content-Type': 'text/x-test' }, 'x'))
  })
  try {
    for (const [path, type] of [['/ctx', 'application/vnd.test+json'], ['/new', 'text/x-test']] as const) {
      const { rawHeaders } = await new Promise<IncomingMessage>((resolve) => httpGet(s.url + path, (res) => { res.resume(); resolve(res) }))
      const isContentType = (name: string, i: number): boolean => i % 2 === 0 && name.toLowerCase() === HttpHeader.ContentType
      assert.equal(rawHeaders[rawHeaders.findIndex(isContentType) + 1], type)
      assert.equal(rawHeaders.filter(isContentType).length, 1)
    }
  } finally {
    await s.stop()
  }
})
