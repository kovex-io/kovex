import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { Kovex } from '../src/app/app.ts'
import { Reply } from '../src/context/reply.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { route } from '../src/routing/spec.ts'
import { ContentNegotiation, jsonCodec, type BodyCodec } from '../src/plugins/content-negotiation/content-negotiation.ts'
import { Validation, ValidationError, ValidatorCache, type ValidationConfig } from '../src/plugins/validation/validation.ts'
import { present, jsonOf, first, record, records } from '../../../test-support/values.ts'
import type { Ctx } from '../src/context/ctx.ts'

const JSON_HEADER = { 'content-type': 'application/json' }

const errorsOf = async (response: Response): Promise<Record<string, unknown>[]> => records((await jsonOf(response)).details)

async function start(configure: (app: Kovex) => void, config?: ValidationConfig, codecs?: BodyCodec[]) {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false })
  if (codecs) app.install(ContentNegotiation, { codecs }); else app.install(ContentNegotiation)
  if (config) app.install(Validation, config); else app.install(Validation)
  configure(app)
  const { port } = await app.listen(0)
  const url = `http://127.0.0.1:${port}`
  return {
    url, stop: () => app.close(),
    post: (path: string, body: unknown) => fetch(url + path, { method: 'POST', body: JSON.stringify(body), headers: JSON_HEADER }),
    get: (path: string) => fetch(url + path)
  }
}

const item = route({
  params: Type.Object({ id: Type.Integer() }),
  query: Type.Object({ limit: Type.Optional(Type.Integer()), flag: Type.Optional(Type.Boolean()) })
})
const create = route({ body: Type.Object({ name: Type.String({ minLength: 2 }), age: Type.Integer() }) })

const echoTypes = (ctx: Ctx<typeof item>) => ({
  id: [typeof ctx.params.id, ctx.params.id], limit: [typeof ctx.query.limit, ctx.query.limit], flag: [typeof ctx.query.flag, ctx.query.flag]
})

test('a valid request reaches the handler with coerced, typed params and query', async () => {
  const s = await start((a) => a.get('/items/:id', item, echoTypes))
  const r = await s.get('/items/42?limit=10&flag=true')
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { id: ['number', 42], limit: ['number', 10], flag: ['boolean', true] })
  await s.stop()
})

test('a valid body is stored on ctx.body', async () => {
  const s = await start((a) => a.post('/people', create, (ctx) => ({ got: ctx.body })))
  const r = await s.post('/people', { name: 'Alice', age: 30 })
  assert.deepEqual(await r.json(), { got: { name: 'Alice', age: 30 } })
  await s.stop()
})

test('a wrong type is 422 problem+json with field errors and without the submitted value', async () => {
  const s = await start((a) => a.post('/people', create, () => 'ok'))
  const r = await s.post('/people', { name: 'Alice', age: 'SUBMITTED-SECRET' })
  assert.equal(r.status, 422)
  assert.match(present(r.headers.get('content-type')), /problem\+json/)
  const text = await r.text()
  assert.doesNotMatch(text, /SUBMITTED-SECRET/)
  const errors = records(record(JSON.parse(text)).details)
  assert.deepEqual(errors.map((e) => [e.in, e.path]), [['body', '/age']])
  assert.equal(typeof first(errors).message, 'string')
  await s.stop()
})

test('failures in several parts are reported together', async () => {
  const both = route({ params: Type.Object({ id: Type.Integer() }), body: Type.Object({ name: Type.String() }) })
  const s = await start((a) => a.post('/x/:id', both, () => 'ok'))
  const errors = await errorsOf(await s.post('/x/abc', { name: 5 }))
  assert.deepEqual(errors.map((e) => e.in).sort(), ['body', 'params'])
  await s.stop()
})

test('status is configurable and onInvalid can replace the response', async () => {
  const a = await start((app) => app.post('/people', create, () => 'ok'), { status: 400 })
  assert.equal((await a.post('/people', { name: 1 })).status, 400)
  await a.stop()
  const b = await start((app) => app.post('/people', create, () => 'ok'), {
    onInvalid: (error, ctx) => { assert.ok(error instanceof ValidationError); return ctx.reply(418, { n: error.errors.length }) }
  })
  const r = await b.post('/people', { name: 1 })
  assert.equal(r.status, 418)
  assert.equal(Number((await jsonOf(r)).n) > 0, true)
  await b.stop()
})

test('unknownKeys: reject (default), strip and keep, at any depth', async () => {
  const nested = route({ body: Type.Object({ user: Type.Object({ name: Type.String() }) }) })
  const payload = { user: { name: 'A', extra: 1 }, top: 2 }
  const rejecting = await start((a) => a.post('/n', nested, (ctx) => ({ got: ctx.body })))
  const r = await rejecting.post('/n', payload)
  assert.equal(r.status, 422)
  const paths = (await errorsOf(r)).map((e) => e.path).sort()
  assert.deepEqual(paths, ['/top', '/user/extra'])
  await rejecting.stop()
  const stripping = await start((a) => a.post('/n', nested, (ctx) => ({ got: ctx.body })), { unknownKeys: 'strip' })
  assert.deepEqual(await (await stripping.post('/n', payload)).json(), { got: { user: { name: 'A' } } })
  await stripping.stop()
  const keeping = await start((a) => a.post('/n', nested, (ctx) => ({ got: ctx.body })), { unknownKeys: 'keep' })
  assert.deepEqual(await (await keeping.post('/n', payload)).json(), { got: payload })
  await keeping.stop()
})

test('unknown query keys are rejected by default', async () => {
  const s = await start((a) => a.get('/items/:id', item, echoTypes))
  const r = await s.get('/items/1?limit=1&sneaky=1')
  assert.equal(r.status, 422)
  assert.deepEqual((await jsonOf(r)).details, [{ in: 'query', path: '/sneaky', message: 'unknown property' }])
  await s.stop()
})

test('coercion accepts canonical numbers and booleans only', async () => {
  const s = await start((a) => a.get('/items/:id', item, echoTypes))
  const accepted = async (path: string) => (await s.get(path)).status
  assert.equal(await accepted('/items/42'), 200)
  assert.equal(await accepted('/items/-7?limit=0'), 200)
  assert.equal(await accepted('/items/1?flag=false'), 200)
  for (const bad of ['/items/1e3', '/items/%2042', '/items/NaN', '/items/9007199254740993', '/items/007', '/items/%2B5', '/items/1.0',
    '/items/1?limit=', '/items/1?limit=1e3', '/items/1?limit=1&limit=2', '/items/1?flag=1', '/items/1?flag=TRUE', '/items/abc']) {
    assert.equal(await accepted(bad), 422, bad)
  }
  await s.stop()
})

test('coerce: false leaves strings alone, so numeric schemas fail', async () => {
  const s = await start((a) => a.get('/items/:id', item, echoTypes), { coerce: false })
  assert.equal((await s.get('/items/42')).status, 422)
  await s.stop()
})

test('a missing required body is reported as such', async () => {
  const s = await start((a) => a.post('/people', create, () => 'ok'))
  const r = await fetch(s.url + '/people', { method: 'POST' })
  assert.equal(r.status, 422)
  assert.deepEqual((await jsonOf(r)).details, [{ in: 'body', path: '', message: 'body is required' }])
  await s.stop()
})

test('a JSON null body does not satisfy an object schema', async () => {
  const s = await start((a) => a.post('/people', create, () => 'ok'))
  assert.equal((await s.post('/people', null)).status, 422)
  await s.stop()
})

test('maxErrors caps the list', async () => {
  const wide = route({ body: Type.Object({ a: Type.Integer(), b: Type.Integer(), c: Type.Integer(), d: Type.Integer() }) })
  const s = await start((a) => a.post('/w', wide, () => 'ok'), { maxErrors: 2 })
  const errors = await errorsOf(await s.post('/w', { a: 'x', b: 'x', c: 'x', d: 'x' }))
  assert.equal(errors.length, 2)
  await s.stop()
})

const DEFAULT_MAX_ERRORS = 20
const MANY_BAD_FIELDS = 1000

test('maxErrors: undefined keeps the default cap, even for a huge number of bad fields', async () => {
  const s = await start((a) => a.post('/people', create, () => 'ok'), { maxErrors: undefined })
  const payload = Object.fromEntries(Array.from({ length: MANY_BAD_FIELDS }, (_, index) => [`field${index}`, index]))
  const r = await s.post('/people', payload)
  assert.equal(r.status, 422)
  assert.equal((await errorsOf(r)).length, DEFAULT_MAX_ERRORS)
  await s.stop()
})

test('an option set to undefined keeps its default', async () => {
  const s = await start((a) => a.get('/items/:id', item, echoTypes), { status: undefined, coerce: undefined, unknownKeys: undefined })
  assert.equal((await s.get('/items/42')).status, 200)
  assert.equal((await s.get('/items/42?sneaky=1')).status, 422)
  await s.stop()
})

test('a route whose meta declares a query that is not a schema fails closed: 500, the handler never runs', async () => {
  let reached = false
  const s = await start((a) => a.route('GET', '/odd', () => { reached = true; return 'ok' }, { query: 'not a schema' }))
  assert.equal((await s.get('/odd?a=1')).status, 500)
  assert.equal(reached, false)
  await s.stop()
})

test('a maxErrors that is not a non-negative safe integer is refused at install', () => {
  for (const maxErrors of [Infinity, Number.NaN, -1, 1.5]) {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false })
    assert.throws(() => app.install(Validation, { maxErrors }), RangeError, String(maxErrors))
  }
})

test('routes without schemas are left untouched', async () => {
  const s = await start((a) => a.get('/plain', route({ summary: 'no schemas' }), (ctx) => ({ q: { ...ctx.query } })))
  assert.deepEqual(await (await s.get('/plain?a=1&a=2')).json(), { q: { a: ['1', '2'] } })
  await s.stop()
})

test('the validator cache compiles each schema once', () => {
  const cache = new ValidatorCache()
  const schema = Type.Object({ a: Type.String() })
  assert.equal(cache.get(schema), cache.get(schema))
  assert.notEqual(cache.get(schema), cache.get(Type.Object({ a: Type.String() })))
})

test('Reply values from onInvalid are used as they are', async () => {
  const s = await start((a) => a.post('/people', create, () => 'ok'), { onInvalid: () => new Reply(409, {}, 'custom') })
  const r = await s.post('/people', { name: 1 })
  assert.equal(r.status, 409)
  assert.equal(await r.text(), 'custom')
  await s.stop()
})

test('inherited Object.prototype names are unknown keys too, at any depth', async () => {
  const nested = route({ body: Type.Object({ user: Type.Object({ name: Type.String() }) }) })
  const s = await start((a) => a.post('/n', nested, (ctx) => ({ got: ctx.body })))
  const r = await s.post('/n', { user: { name: 'A', constructor: { x: 1 }, toString: 'y' }, hasOwnProperty: 1, valueOf: 2 })
  assert.equal(r.status, 422)
  const paths = (await errorsOf(r)).map((e) => e.path).sort()
  assert.deepEqual(paths, ['/hasOwnProperty', '/user/constructor', '/user/toString', '/valueOf'])
  await s.stop()
})

const AMOUNT_BODY = route({ body: Type.Object({ amount: Type.Integer() }) })
const TEXT_TYPE = 'application/x-test-text'

async function startWithTextCodec(config?: ValidationConfig) {
  const textCodec: BodyCodec = { contentType: TEXT_TYPE, textValues: true, parse: (body) => ({ amount: body.toString() }) }
  return start((app) => app.post('/amount', AMOUNT_BODY, (ctx) => ({ amount: ctx.body.amount, type: typeof ctx.body.amount })), config, [jsonCodec, textCodec])
}

test('with coerce, a body parsed from text has "3" converted for an Integer field', async () => {
  const s = await startWithTextCodec()
  const r = await fetch(`${s.url}/amount`, { method: 'POST', body: '3', headers: { 'content-type': TEXT_TYPE } })
  assert.equal(r.status, 200)
  assert.deepEqual(await jsonOf(r), { amount: 3, type: 'number' })
  await s.stop()
})

test('a JSON body is not converted: "3" for an Integer field is refused by Validation (422)', async () => {
  const s = await startWithTextCodec()
  const r = await s.post('/amount', { amount: '3' })
  assert.equal(r.status, 422)
  await s.stop()
})
