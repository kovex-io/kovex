import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { Type } from 'typebox'
import { Kovex, Reply, appendHeader, createLogger, route, HttpStatus, HttpHeader, MediaType } from '../src/index.ts'
import { ContentNegotiation } from '../src/plugins/content-negotiation/index.ts'
import { Validation } from '../src/plugins/validation/index.ts'
import { inject } from '../src/testing/index.ts'
import { InjectMessage } from '../src/testing/inject.ts'
import type { Injectable } from '../src/testing/index.ts'
import { Bytes } from '../src/support/text/units.ts'

const newApp = (): Kovex => new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })

test('inject answers a GET route with its status and JSON body', async () => {
  const app = newApp()
  app.get('/items/:id', (ctx) => ({ id: ctx.params.id }))
  const response = await inject(app, { path: '/items/7' })
  assert.equal(response.status, HttpStatus.OK)
  assert.deepEqual(response.json(), { id: '7' })
})

test('a request header named __proto__ is an own key of a prototype-less header object, as on the wire', async () => {
  const app = newApp()
  app.get('/headers', (ctx) => ({ own: Object.hasOwn(ctx.headers, '__proto__'), bare: Object.getPrototypeOf(ctx.headers) === null }))
  const response = await inject(app, { path: '/headers', headers: { ['__proto__']: 'x' } })
  assert.deepEqual(response.json(), { own: true, bare: true })
})

test('GET http://example.test/thing reaches the /thing route and keeps its query', async () => {
  const app = newApp()
  app.get('/thing', (ctx) => ({ query: ctx.rawQuery }))
  const response = await inject(app, { path: 'http://example.test/thing?a=1' })
  assert.equal(response.status, HttpStatus.OK)
  assert.deepEqual(response.json(), { query: 'a=1' })
})

test('a target that is neither origin-form nor absolute-form is a 404', async () => {
  const app = newApp()
  app.get('/thing', () => ({ ok: true }))
  const response = await inject(app, { path: 'thing' })
  assert.equal(response.status, HttpStatus.NotFound)
})

test('an object body is sent as JSON that ContentNegotiation parses', async () => {
  const app = newApp()
  app.install(ContentNegotiation)
  app.install(Validation)
  app.post('/echo', route({ body: Type.Object({ name: Type.String() }) }), (ctx) => ({ got: ctx.body.name }))
  const response = await inject(app, { method: 'POST', path: '/echo', body: { name: 'ada' } })
  assert.equal(response.status, HttpStatus.OK)
  assert.deepEqual(response.json(), { got: 'ada' })
})

test('every value of a repeated reply header is returned', async () => {
  const app = newApp()
  app.get('/cookies', () => {
    const reply = new Reply(HttpStatus.OK, {}, null)
    appendHeader(reply, HttpHeader.SetCookie, 'a=1')
    appendHeader(reply, HttpHeader.SetCookie, 'b=2')
    return reply
  })
  const response = await inject(app, { path: '/cookies' })
  assert.deepEqual(response.headers[HttpHeader.SetCookie], ['a=1', 'b=2'])
})

test('a streamed reply is collected into the body', async () => {
  const app = newApp()
  app.get('/stream', () => new Reply(HttpStatus.OK, { [HttpHeader.ContentType]: MediaType.Text }, Readable.from(['one,', 'two'])))
  const response = await inject(app, { path: '/stream' })
  assert.equal(response.text(), 'one,two')
})

test('a handler that throws is answered 500 with a problem body', async () => {
  const app = newApp()
  app.get('/boom', () => { throw new Error('boom') })
  const response = await inject(app, { path: '/boom' })
  assert.equal(response.status, HttpStatus.InternalServerError)
  assert.equal(response.headers[HttpHeader.ContentType], MediaType.ProblemJson)
})

test('every injected reply carries the request id header', async () => {
  const app = newApp()
  app.get('/hi', () => 'hi')
  const response = await inject(app, { path: '/hi' })
  assert.ok(response.headers[HttpHeader.XRequestId])
})

test('a reply header is read back under its lower-case name, as on the wire', async () => {
  const app = newApp()
  app.get('/h', () => new Reply(HttpStatus.OK, { 'X-Custom': 'v' }, null))
  const response = await inject(app, { path: '/h' })
  assert.equal(response.headers['x-custom'], 'v')
  assert.equal(response.headers['X-Custom'], undefined)
})

test('a handler that settles without sending is rejected with the NoReply message', async () => {
  const silent: Injectable = { handler: () => () => undefined }
  await assert.rejects(inject(silent, { path: '/' }), { message: InjectMessage.NoReply })
})

test('a HEAD reply has an empty body', async () => {
  const app = newApp()
  app.get('/page', () => 'content')
  const response = await inject(app, { method: 'HEAD', path: '/page' })
  assert.equal(response.status, HttpStatus.OK)
  assert.equal(response.body.length, 0)
})

for (const status of [HttpStatus.NoContent, HttpStatus.NotModified]) {
  test(`a ${status} reply has an empty body`, async () => {
    const app = newApp()
    app.get('/x', () => new Reply(status, {}, 'content'))
    const response = await inject(app, { path: '/x' })
    assert.equal(response.status, status)
    assert.equal(response.body.length, 0)
  })
}

test('a route bodyLimit is refused over a socket and not applied by inject', async () => {
  const limit = Bytes.KiB
  const body = new Uint8Array(2 * limit)
  const app = newApp()
  app.post('/up', route({ bodyLimit: limit }), (ctx) => String(ctx.rawBody.length))
  const { port } = await app.listen(0, '127.0.0.1')
  try {
    const wire = await fetch(`http://127.0.0.1:${port}/up`, { method: 'POST', body })
    assert.equal(wire.status, HttpStatus.ContentTooLarge)
    const injected = await inject(app, { method: 'POST', path: '/up', body: Buffer.from(body) })
    assert.equal(injected.status, HttpStatus.OK)
    assert.equal(injected.text(), String(body.length))
  } finally {
    await app.close()
  }
})

test('a handler\'s Content-Type in any case replaces the default, through inject', async () => {
  const app = newApp()
  app.get('/doc', (ctx) => ctx.reply(HttpStatus.OK, { a: 1 }, { 'Content-Type': 'application/vnd.test+json' }))
  const response = await inject(app, { path: '/doc' })
  assert.equal(response.headers[HttpHeader.ContentType], 'application/vnd.test+json')
})

test('a handler that sets Content-Type on its own ctx.json reply sends one Content-Type, through inject', async () => {
  for (const spelling of ['Content-Type', 'CONTENT-TYPE', 'content-type']) {
    const app = newApp()
    app.get('/own-json', (ctx) => {
      const reply = ctx.json({ ok: true })
      reply.headers[spelling] = 'application/vnd.test+json'
      return reply
    })
    const response = await inject(app, { path: '/own-json' })
    const contentTypes = Object.keys(response.headers).filter((name) => name.toLowerCase() === HttpHeader.ContentType)
    assert.deepEqual(contentTypes, [HttpHeader.ContentType], spelling)
    assert.equal(response.headers[HttpHeader.ContentType], 'application/vnd.test+json', spelling)
  }
})

test('a reply header named __PROTO__ with a list comes back as one own __proto__ header and no index header, through inject', async () => {
  const app = newApp()
  app.get('/proto', (ctx) => {
    const reply = ctx.json({ ok: true })
    reply.headers['__PROTO__'] = ['z']
    return reply
  })
  const response = await inject(app, { path: '/proto' })
  assert.equal(Object.hasOwn(response.headers, '0'), false)
  assert.equal(Object.hasOwn(response.headers, '__proto__'), true)
  assert.deepEqual(response.headers['__proto__'], ['z'])
})

test('a __PROTO__ header given to ctx.reply comes back as one own __proto__ header and no index header, through inject', async () => {
  const app = newApp()
  app.get('/proto', (ctx) => ctx.reply(HttpStatus.OK, { ok: true }, { '__PROTO__': ['z'] }))
  const response = await inject(app, { path: '/proto' })
  assert.equal(Object.hasOwn(response.headers, '0'), false)
  assert.deepEqual(response.headers['__proto__'], ['z'])
})

test('a lower-case __proto__ assigned on a ctx.json reply comes back with no index header and no __proto__ header, through inject', async () => {
  const app = newApp()
  app.get('/proto', (ctx) => {
    const reply = ctx.json({ ok: true })
    reply.headers['__proto__'] = ['z']
    return reply
  })
  const response = await inject(app, { path: '/proto' })
  assert.equal(Object.hasOwn(response.headers, '0'), false)
  assert.equal(Object.hasOwn(response.headers, '__proto__'), false)
})

test('an enumerable key on Object.prototype does not become a reply header, through inject', async () => {
  const app = newApp()
  app.get('/plain', (ctx) => ctx.json({ ok: true }))
  Object.defineProperty(Object.prototype, 'x-inject-polluted', { value: 'v', enumerable: true, configurable: true })
  try {
    const response = await inject(app, { path: '/plain' })
    assert.equal(Object.hasOwn(response.headers, 'x-inject-polluted'), false)
  } finally {
    Reflect.deleteProperty(Object.prototype, 'x-inject-polluted')
  }
})

test('a lower-case reply header name that is not a token is not sent, through inject', async () => {
  const app = newApp()
  app.get('/space', (ctx) => {
    const reply = ctx.json({ ok: true })
    reply.headers['bad name'] = 'a=1'
    return reply
  })
  const outcome = await inject(app, { path: '/space' }).then((response) => Object.keys(response.headers), (error: unknown) => error)
  assert.ok(outcome instanceof Error, `the reply was sent with the headers ${String(outcome)}`)
})

test('an empty reply header name is refused, through inject', async () => {
  const app = newApp()
  app.get('/empty', (ctx) => {
    const reply = ctx.json({ ok: true })
    reply.headers[''] = 'a=1'
    return reply
  })
  const outcome = await inject(app, { path: '/empty' }).then((response) => Object.keys(response.headers), (error: unknown) => error)
  assert.ok(outcome instanceof Error, `the reply was sent with the headers ${String(outcome)}`)
})

test('a reply header name with the Kelvin sign is not sent, through inject', async () => {
  const app = newApp()
  app.get('/kelvin', (ctx) => {
    const reply = ctx.json({ ok: true })
    reply.headers['Set-CookiK'] = 'a=1'
    return reply
  })
  const outcome = await inject(app, { path: '/kelvin' }).then((response) => Object.keys(response.headers), (error: unknown) => error)
  assert.ok(outcome instanceof Error, `the reply was sent with the headers ${String(outcome)}`)
})
