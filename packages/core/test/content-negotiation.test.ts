import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { ContentNegotiation, acceptsMediaType, jsonCodec, parseBody, type BodyCodec, type ContentNegotiationConfig } from '../src/plugins/content-negotiation/content-negotiation.ts'
import { HttpError } from '../src/support/errors/errors.ts'
import { Reply } from '../src/context/reply.ts'
import { Validation } from '../src/plugins/validation/validation.ts'
import { t } from '../src/index.ts'
import { jsonOf, text } from '../../../test-support/values.ts'

type RequestBody = NonNullable<Parameters<typeof fetch>[1]>['body']

async function start(config?: ContentNegotiationConfig) {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false })
  if (config) app.install(ContentNegotiation, config); else app.install(ContentNegotiation)
  app.install(Validation)
  app.post('/echo', (ctx) => ({ body: ctx.body ?? null, empty: ctx.body === undefined }))
  app.get('/ping', () => 'pong')
  app.post('/raw', (ctx) => ctx.rawBody.toString())
  app.post('/any', (ctx) => ctx.body)
  app.post('/strict', { body: t.Object({ a: t.Optional(t.Number()) }) }, () => ({ ok: true }))
  app.get('/typed', { response: { 200: t.Object({ ok: t.Boolean() }) } }, () => ({ ok: true }))
  app.get('/html', () => new Reply(200, { 'content-type': 'text/html' }, '<p>x</p>'))
  app.get('/html-declared', { response: { 200: t.Object({ ok: t.Boolean() }) } }, () => new Reply(200, { 'content-type': 'text/html' }, '<p>x</p>'))
  const { port } = await app.listen(0)
  const url = `http://127.0.0.1:${port}`
  const post = (body: RequestBody, headers: Record<string, string> = {}) =>
    fetch(`${url}/echo`, { method: 'POST', body, headers })
  return { app, url, post, stop: () => app.close() }
}
const json = (value: unknown) => JSON.stringify(value)
const JSON_HEADER = { 'content-type': 'application/json' }

test('a JSON body is parsed into ctx.body', async () => {
  const s = await start()
  const r = await s.post(json({ a: [1, 2], b: 'x' }), JSON_HEADER)
  assert.equal(r.status, 200)
  assert.deepEqual((await jsonOf(r)).body, { a: [1, 2], b: 'x' })
  await s.stop()
})

test('Content-Type is matched on the media type: parameters and case are ignored', async () => {
  const s = await start()
  for (const type of ['application/json; charset=utf-8', 'APPLICATION/JSON', ' application/json ;charset=UTF-8']) {
    assert.equal((await s.post(json({ ok: 1 }), { 'content-type': type })).status, 200, type)
  }
  await s.stop()
})

test('a route with a body schema answers 415 for an unknown or missing Content-Type', async () => {
  const s = await start()
  const strict = (body: RequestBody, headers: Record<string, string> = {}) => fetch(`${s.url}/strict`, { method: 'POST', body, headers })
  const wrong = await strict(json({}), { 'content-type': 'application/problem+json' })
  assert.equal(wrong.status, 415)
  assert.match(text((await jsonOf(wrong)).detail), /^Supported media types:.*application\/json/)
  assert.equal((await strict(json({}), { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await strict(new TextEncoder().encode(json({})))).status, 415) // no content-type header at all
  await s.stop()
})

test('an unknown path is 404 whatever the content type', async () => {
  const s = await start()
  const r = await fetch(`${s.url}/nope`, { method: 'POST', body: '<a/>', headers: { 'content-type': 'application/xml' } })
  assert.equal(r.status, 404)
  await s.stop()
})

test('a schemaless route receives an unknown media type unparsed', async () => {
  const s = await start()
  const r = await fetch(`${s.url}/raw`, { method: 'POST', body: 'hi', headers: { 'content-type': 'text/plain' } })
  assert.equal(r.status, 200)
  assert.equal(await r.text(), 'hi')
  await s.stop()
})

test('a schemaless route still gets JSON parsed', async () => {
  const s = await start()
  const r = await fetch(`${s.url}/any`, { method: 'POST', body: json({ a: 1 }), headers: JSON_HEADER })
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { a: 1 })
  await s.stop()
})

test('an empty body leaves ctx.body undefined, with or without a Content-Type', async () => {
  const s = await start()
  assert.equal((await jsonOf(await s.post(undefined))).empty, true)
  assert.equal((await jsonOf(await s.post(undefined, JSON_HEADER))).empty, true)
  await s.stop()
})

test('malformed JSON is 400 and the response never echoes the payload', async () => {
  const s = await start()
  const r = await s.post('{"secret": "SUPERSECRET", ', JSON_HEADER)
  assert.equal(r.status, 400)
  const text = await r.text()
  assert.match(text, /problem|Bad Request/i)
  assert.doesNotMatch(text, /SUPERSECRET/)
  await s.stop()
})

test('__proto__ keys are rejected at any depth and nothing is polluted', async () => {
  const s = await start()
  assert.equal((await s.post('{"__proto__":{"polluted":1}}', JSON_HEADER)).status, 400)
  assert.equal((await s.post('{"a":{"b":[{"__proto__":{"polluted":1}}]}}', JSON_HEADER)).status, 400)
  assert.equal(Reflect.get({}, 'polluted'), undefined)
  await s.stop()
})

test('a constructor.prototype body is answered like a __proto__ body', async () => {
  const s = await start()
  assert.equal((await s.post('{"constructor":{"prototype":{"polluted":1}}}', JSON_HEADER)).status, 400)
  assert.equal((await s.post('{"constructor":"Acme Ltd"}', JSON_HEADER)).status, 200)
  await s.stop()
})

test('Accept: requests that exclude JSON are 406 on a route that declares a response schema', async () => {
  const s = await start()
  const get = (accept: string) => fetch(`${s.url}/typed`, { headers: { accept } }).then((r) => r.status)
  assert.equal(await get('text/csv'), 406)
  assert.equal(await get('application/json;q=0'), 406)
  assert.equal(await get('*/*;q=0'), 406)
  assert.equal(await get('*/*'), 200)
  assert.equal(await get('application/*;q=0.5'), 200)
  assert.equal(await get('text/csv, application/json;q=0.9'), 200)
  assert.equal(await get('application/json'), 200)
  assert.equal(await get('application/problem+json'), 200)
  await s.stop()
})

test('Accept: text/html to a route without a response schema is served', async () => {
  const s = await start()
  const r = await fetch(`${s.url}/html`, { headers: { accept: 'text/html' } })
  assert.equal(r.status, 200)
  await s.stop()
})

test('Accept: text/html to a route with a response schema that returns HTML is 406 before the handler', async () => {
  const s = await start()
  const r = await fetch(`${s.url}/html-declared`, { headers: { accept: 'text/html' } })
  assert.equal(r.status, 406)
  await s.stop()
})

test('accept: ignore skips the 406 check', async () => {
  const s = await start({ accept: 'ignore' })
  assert.equal((await fetch(`${s.url}/typed`, { headers: { accept: 'text/html' } })).status, 200)
  await s.stop()
})

test('a custom codec is used for its media type', async () => {
  const csv = { contentType: 'text/csv', parse: (body: Buffer) => body.toString().split('\n').map((line) => line.split(',')) }
  const s = await start({ codecs: [jsonCodec, csv] })
  const r = await s.post('a,b\nc,d', { 'content-type': 'text/csv' })
  assert.deepEqual((await jsonOf(r)).body, [['a', 'b'], ['c', 'd']])
  assert.equal((await s.post(json({ ok: 1 }), JSON_HEADER)).status, 200)
  await s.stop()
})

test('acceptsMediaType: most specific range wins, q=0 excludes', () => {
  assert.equal(acceptsMediaType(undefined, 'application/json'), true)
  assert.equal(acceptsMediaType('', 'application/json'), true)
  assert.equal(acceptsMediaType('application/json;q=0, */*', 'application/json'), false)
  assert.equal(acceptsMediaType('application/*;q=0, application/json', 'application/json'), true)
  assert.equal(acceptsMediaType('text/*', 'application/json'), false)
  assert.equal(acceptsMediaType('Application/JSON', 'application/json'), true)
})

test('a hostile Accept header with a very long q value is parsed in linear time', () => {
  const longDigits = '1'.repeat(15_000)
  const started = performance.now()
  acceptsMediaType(`application/json;q=${longDigits}x`, 'application/json')
  acceptsMediaType(`application/json;q=0.${longDigits}x`, 'application/json')
  acceptsMediaType(`application/json;q=${longDigits}.${longDigits}x`, 'application/json')
  assert.ok(performance.now() - started < 50, `took ${Math.round(performance.now() - started)} ms`)
})

test('q values follow the RFC grammar: up to three decimals between 0 and 1', () => {
  assert.equal(acceptsMediaType('application/json;q=0.001', 'application/json'), true)
  assert.equal(acceptsMediaType('application/json;q=0.000', 'application/json'), false)
  assert.equal(acceptsMediaType('application/json;q=1.000', 'application/json'), true)
  assert.equal(acceptsMediaType('application/json;q=0', 'application/json'), false)
  assert.equal(acceptsMediaType('application/json;q=1', 'application/json'), true)
  assert.equal(acceptsMediaType('application/json;q=0.5, */*;q=0', 'application/json'), true)
})

test('no body and no Content-Type on a route with a body schema is a validation failure', async () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false })
  app.install(ContentNegotiation)
  app.install(Validation)
  app.post('/items', { body: t.Object({ name: t.String() }) }, () => ({ ok: true }))
  const { port } = await app.listen(0)
  try {
    const r = await fetch(`http://127.0.0.1:${port}/items`, { method: 'POST' })
    assert.equal(r.status, 422)
  } finally {
    await app.close()
  }
})

test('a malformed body keeps the parser error as cause', () => {
  const parserError = new SyntaxError('bad')
  const codec: BodyCodec = { contentType: 'application/json', parse: () => { throw parserError } }
  assert.throws(() => parseBody(Buffer.from('x'), codec, 'application/json'), (error: unknown) => error instanceof HttpError && error.cause === parserError)
})

test('a codec receives the full content-type header, parameters included', async () => {
  const received: string[] = []
  const spy: BodyCodec = { contentType: 'multipart/form-data', parse: (_body, contentType) => { received.push(contentType); return {} } }
  const s = await start({ codecs: [jsonCodec, spy] })
  const header = 'multipart/form-data; boundary=x'
  await s.post('x', { 'content-type': header })
  assert.deepEqual(received, [header])
  await s.stop()
})
