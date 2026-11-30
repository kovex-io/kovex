import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Ctx } from '../src/context/ctx.ts'
import { Reply, toReply } from '../src/context/reply.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import type { Logger } from '../src/support/logging/logger.ts'
import { rawRequest } from './helpers/raw-http.ts'

const log = createLogger({ level: 'silent' })
const mk = (target: string, headers: Record<string, string> = {}, method = 'GET') => {
  const h: Record<string, string> = Object.create(null)
  Object.assign(h, { host: 'x', ...headers })
  const raw = rawRequest({ method, target, headers: h, remoteAddress: '1.2.3.4' })
  return new Ctx(raw, Object.create(null), log)
}

test('splits path and raw query', () => {
  const c = mk('/a/b?x=1&y=2')
  assert.equal(c.path, '/a/b')
  assert.equal(c.rawQuery, 'x=1&y=2')
  assert.equal(c.method, 'GET')
  assert.equal(c.ip, '1.2.3.4')
})

test('query parses lazily, repeats become arrays, + is a space, values are decoded', () => {
  const q = mk('/?a=1&a=2&b=%20x&c=a+b&flag').query
  assert.deepEqual({ ...q }, { a: ['1', '2'], b: ' x', c: 'a b', flag: '' })
})

test('query is prototype-safe and tolerates malformed encoding', () => {
  const q = mk('/?__proto__=1&constructor=2&bad=%zz').query
  assert.equal(Object.getPrototypeOf(q), null)
  assert.equal(Reflect.get({}, 'polluted'), undefined)
  assert.equal(q['__proto__'], '1')
  assert.equal(q.bad, '%zz')
})

test('request id: safe incoming value is kept, unsafe is replaced', () => {
  assert.equal(mk('/', { 'x-request-id': 'abc-123' }).id, 'abc-123')
  const bad = mk('/', { 'x-request-id': 'a bé' }).id
  assert.match(bad, /^[0-9a-f-]{36}$/)
  assert.match(mk('/').id, /^[0-9a-f-]{36}$/)
})

test('state is a null-prototype object', () => {
  assert.equal(Object.getPrototypeOf(mk('/').state), null)
})

test('toReply converts return values', () => {
  assert.equal(toReply(undefined).status, 204)
  assert.equal(toReply(null).status, 204)
  const s = toReply('hi')
  assert.equal(s.body, 'hi'); assert.equal(s.headers['content-type'], 'text/plain; charset=utf-8')
  const b = toReply(Buffer.from('x'))
  assert.equal(b.headers['content-type'], 'application/octet-stream')
  const j = toReply({ a: 1 })
  assert.equal(j.body, '{"a":1}'); assert.equal(j.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(j.status, 200)
  const r = new Reply(418, {}, null)
  assert.equal(toReply(r), r)
})

test('toReply throws on unserializable values', () => {
  const a: Record<string, unknown> = {}; a.a = a
  assert.throws(() => toReply(a))
  assert.throws(() => toReply({ n: 1n }))
})

test('reply() and json() set status, body and headers', () => {
  const c = mk('/')
  const r = c.reply(201, { id: 1 }, { location: '/x/1' })
  assert.equal(r.status, 201)
  assert.equal(r.headers.location, '/x/1')
  assert.equal(r.body, '{"id":1}')
  assert.equal(c.json({ a: 1 }).status, 200)
  assert.equal(c.json({ a: 1 }, 202).status, 202)
  assert.equal(c.reply(204).status, 204)
})

test('rawBody is the request buffer; body starts undefined and is set by setParsed', () => {
  const c = mk('/')
  assert.equal(c.rawBody.length, 0)
  assert.equal(c.body, undefined)
  c.setParsed({ body: { a: 1 } })
  assert.deepEqual(c.body, { a: 1 })
})

test('setParsed replaces params and query and leaves other parts untouched', () => {
  const c = mk('/?x=1')
  const before = c.params
  c.setParsed({ query: { x: 1 } })
  assert.deepEqual(c.query, { x: 1 })
  assert.equal(c.params, before)
  c.setParsed({ params: { id: 7 } })
  assert.deepEqual(c.params, { id: 7 })
  assert.deepEqual(c.query, { x: 1 })
  c.setParsed({})
  assert.deepEqual(c.params, { id: 7 })
})

test('the request logger is created on first use, so a request that never logs creates none', () => {
  let children = 0
  const root = createLogger({ level: 'silent' })
  const counting: Logger = { ...root, child: (bindings) => { children++; return root.child(bindings) } }
  const raw = rawRequest({ method: 'GET', target: '/', headers: Object.create(null), remoteAddress: '1.2.3.4' })
  const c = new Ctx(raw, Object.create(null), counting)
  assert.equal(children, 0)
  c.log.info('first')
  assert.equal(children, 1)
  c.log.info('second')
  assert.equal(children, 1)
})

test('ctx.json sends a string as a JSON text', () => {
  const r = mk('/').json('ok')
  assert.match(String(r.headers['content-type']), /^application\/json/)
  assert.equal(r.body, '"ok"')
})

test('ctx.reply with a string stays text/plain', () => {
  const r = mk('/').reply(200, 'ok')
  assert.match(String(r.headers['content-type']), /^text\/plain/)
  assert.equal(r.body, 'ok')
})

test('ctx.json of undefined still sends null', () => {
  const r = mk('/').json(undefined)
  assert.equal(r.body, 'null')
})

test('adopt returns a Reply the request built and copies one it did not', () => {
  const ctx = mk('/')
  const built = ctx.json({ a: 1 })
  assert.equal(ctx.adopt(built), built)
  const shared = new Reply(200, {}, null)
  const adopted = ctx.adopt(shared)
  assert.notEqual(adopted, shared)
  assert.equal(ctx.adopt(adopted), adopted)
})
