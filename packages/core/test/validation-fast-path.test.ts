import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { Kovex } from '../src/app/app.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { route } from '../src/routing/spec.ts'
import { ContentNegotiation } from '../src/plugins/content-negotiation/content-negotiation.ts'
import { Validation, ValidatorCache, UnknownKeys, RequestPart, GenericPartChecker, FastPathPartChecker } from '../src/plugins/validation/validation.ts'
import type { ValidationConfig } from '../src/plugins/validation/validation.ts'
import type { Settings, PartRequest } from '../src/plugins/validation/validation.ts'
import type { ArtifactLookup, PrepareFn } from '../src/app/artifacts.ts'
import { artifactKey, schemaFingerprint } from '../src/app/artifacts.ts'
import { routeKey } from '../src/routing/route-key.ts'
import type { Ctx } from '../src/context/ctx.ts'

const JSON_HEADER = { 'content-type': 'application/json' }

async function start(configure: (app: Kovex) => void, config?: ValidationConfig) {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false })
  app.install(ContentNegotiation)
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

const echoTypes = (ctx: Ctx<typeof item>) => ({
  id: [typeof ctx.params.id, ctx.params.id], limit: [typeof ctx.query.limit, ctx.query.limit], flag: [typeof ctx.query.flag, ctx.query.flag]
})

describe('PartChecker interface and GenericPartChecker', () => {
  const settings: Settings = { unknownKeys: UnknownKeys.Reject, coerce: true, status: 422, maxErrors: 20, onInvalid: undefined }
  const cache = new ValidatorCache()

    test('checks params with coercion', () => {
    const checker = new GenericPartChecker(settings, cache)
    const schema = Type.Object({ id: Type.Integer() })
    const request: PartRequest = { part: RequestPart.Params, schema, original: { id: '42' }, artifactKey: 'GET /items/:id#params', textValues: true }
    const result = checker.check(request)
    assert.equal(result.errors.length, 0)
    assert.deepEqual(result.value, { id: 42 })
  })

  test('checks query with coercion', () => {
    const checker = new GenericPartChecker(settings, cache)
    const schema = Type.Object({ limit: Type.Optional(Type.Integer()), flag: Type.Optional(Type.Boolean()) })
    const request: PartRequest = { part: RequestPart.Query, schema, original: { limit: '10', flag: 'true' }, artifactKey: 'GET /items/:id#query', textValues: true }
    const result = checker.check(request)
    assert.equal(result.errors.length, 0)
    assert.deepEqual(result.value, { limit: 10, flag: true })
  })

  test('checks body without coercion', () => {
    const checker = new GenericPartChecker(settings, cache)
    const schema = Type.Object({ name: Type.String({ minLength: 2 }), age: Type.Integer() })
    const request: PartRequest = { part: RequestPart.Body, schema, original: { name: 'Alice', age: 30 }, artifactKey: 'POST /people#body', textValues: false }
    const result = checker.check(request)
    assert.equal(result.errors.length, 0)
    assert.deepEqual(result.value, { name: 'Alice', age: 30 })
  })

  test('rejects non-canonical numbers', () => {
    const checker = new GenericPartChecker(settings, cache)
    const schema = Type.Object({ id: Type.Integer() })
    const request: PartRequest = { part: RequestPart.Params, schema, original: { id: '007' }, artifactKey: 'GET /items/:id#params', textValues: true }
    const result = checker.check(request)
    assert.ok(result.errors.length > 0)
    const error = result.errors[0]
    assert.ok(error !== undefined)
    assert.equal(error.message, 'must be written in canonical form (no padding, sign, exponent or leading zeros)')
  })
})

describe('FastPathPartChecker decorator', () => {
  const settings: Settings = { unknownKeys: UnknownKeys.Reject, coerce: true, status: 422, maxErrors: 20, onInvalid: undefined }
  const cache = new ValidatorCache()

  class StubLookup implements ArtifactLookup {
    #prepare: (key: string) => PrepareFn | undefined

    constructor(prepareFn: (key: string) => PrepareFn | undefined) {
      this.#prepare = prepareFn
    }

    prepare(key: string): PrepareFn | undefined {
      return this.#prepare(key)
    }

    openapi(): undefined {
      return undefined
    }
  }

  test('uses the fast path value when Check agrees', () => {
    const stubLookup = new StubLookup((key) => {
      if (key === 'GET /items/:id#params') {
        return () => ({ id: 7 })
      }
      return undefined
    })
    const inner = new GenericPartChecker(settings, cache)
    const checker = new FastPathPartChecker(inner, stubLookup, settings, cache)
    const schema = Type.Object({ id: Type.Integer() })
    const request: PartRequest = { part: RequestPart.Params, schema, original: '42', artifactKey: 'GET /items/:id#params', textValues: true }
    const result = checker.check(request)
    assert.equal(result.errors.length, 0)
    assert.deepEqual(result.value, { id: 7 })
  })

  test('a text body takes the generic path even when a fast-path artifact exists', () => {
    const stubLookup = new StubLookup(() => () => ({ id: 99 }))
    const checker = new FastPathPartChecker(new GenericPartChecker(settings, cache), stubLookup, settings, cache)
    const schema = Type.Object({ id: Type.Integer() })
    const request: PartRequest = { part: RequestPart.Body, schema, original: { id: '42' }, artifactKey: 'POST /items#body', textValues: true }
    assert.deepEqual(checker.check(request).value, { id: 42 })
  })

  test('falls back to the generic checker when prepare returns undefined', () => {
    const stubLookup = new StubLookup(() => undefined)
    const inner = new GenericPartChecker(settings, cache)
    const checker = new FastPathPartChecker(inner, stubLookup, settings, cache)
    const schema = Type.Object({ id: Type.Integer() })
    const request: PartRequest = { part: RequestPart.Params, schema, original: { id: '42' }, artifactKey: 'GET /items/:id#params', textValues: true }
    const result = checker.check(request)
    assert.equal(result.errors.length, 0)
    assert.deepEqual(result.value, { id: 42 })
  })

  test('falls back when Check rejects the fast result', () => {
    const stubLookup = new StubLookup((key) => {
      if (key === 'GET /items/:id#params') {
        return () => ({ id: 'x' }) // invalid integer
      }
      return undefined
    })
    const inner = new GenericPartChecker(settings, cache)
    const checker = new FastPathPartChecker(inner, stubLookup, settings, cache)
    const schema = Type.Object({ id: Type.Integer() })
    const request: PartRequest = { part: RequestPart.Params, schema, original: { id: '42' }, artifactKey: 'GET /items/:id#params', textValues: true }
    const result = checker.check(request)
    assert.equal(result.errors.length, 0)
    assert.deepEqual(result.value, { id: 42 })
  })

  test('skips the fast path for params and query when coerce is false, but not for body', () => {
    const noCoerceSettings: Settings = { ...settings, coerce: false }
    const stubLookup = new StubLookup((key) => {
      if (key === 'GET /items/:id#params') {
        return () => ({ id: 7 })
      }
      if (key === 'GET /items/:id#query') {
        return () => ({ limit: 5 })
      }
      if (key === 'POST /people#body') {
        return () => ({ name: 'Fast', age: 99 })
      }
      return undefined
    })
    const inner = new GenericPartChecker(noCoerceSettings, cache)
    const checker = new FastPathPartChecker(inner, stubLookup, noCoerceSettings, cache)

    const paramsRequest: PartRequest = { part: RequestPart.Params, schema: Type.Object({ id: Type.Integer() }), original: { id: '42' }, artifactKey: 'GET /items/:id#params', textValues: true }
    const paramsResult = checker.check(paramsRequest)
    assert.equal(paramsResult.errors.length, 1) // generic path rejects non-canonical without coercion

    const queryRequest: PartRequest = { part: RequestPart.Query, schema: Type.Object({ limit: Type.Optional(Type.Integer()) }), original: { limit: '10' }, artifactKey: 'GET /items/:id#query', textValues: true }
    const queryResult = checker.check(queryRequest)
    assert.equal(queryResult.errors.length, 1)

    const bodyRequest: PartRequest = { part: RequestPart.Body, schema: Type.Object({ name: Type.String(), age: Type.Integer() }), original: { name: 'Alice', age: 30 }, artifactKey: 'POST /people#body', textValues: false }
    const bodyResult = checker.check(bodyRequest)
    assert.equal(bodyResult.errors.length, 0)
    assert.deepEqual(bodyResult.value, { name: 'Fast', age: 99 })
  })

  test('an empty lookup behaves exactly like the generic checker (Null Object)', () => {
    const emptyLookup = new StubLookup(() => undefined)
    const genericChecker = new GenericPartChecker(settings, cache)
    const fastChecker = new FastPathPartChecker(genericChecker, emptyLookup, settings, cache)

    const schema = Type.Object({ id: Type.Integer() })
    const request: PartRequest = { part: RequestPart.Params, schema, original: { id: '42' }, artifactKey: 'GET /items/:id#params', textValues: true }

    const genericResult = genericChecker.check(request)
    const fastResult = fastChecker.check(request)

    assert.deepEqual(fastResult, genericResult)
  })
})

// A hand-written fast path for the query schema below. It answers only inputs it can prove, and returns undefined for the
// rest, which the generic checker then handles. Its results must equal the generic checker's for every corpus input.
const QUERY_KEY = 'GET /items/:id#query'
const CANONICAL_INTEGER = /^(0|[1-9]\d*)$/
const handWrittenPrepare: PrepareFn = (input) => {
  if (typeof input !== 'object' || input === null || !('id' in input)) return undefined
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (key === 'id' || key === 'limit') {
      if (typeof value !== 'string' || !CANONICAL_INTEGER.test(value)) return undefined
      out[key] = Number(value)
    } else if (key === 'flag') {
      if (value !== 'true' && value !== 'false') return undefined
      out[key] = value === 'true'
    } else {
      return undefined
    }
  }
  return out
}

class CountingLookup implements ArtifactLookup {
  calls = 0
  answered = 0
  openapi(): undefined { return undefined }
  prepare(key: string): PrepareFn | undefined {
    if (key !== QUERY_KEY) return undefined
    return (input) => {
      this.calls += 1
      const result = handWrittenPrepare(input)
      if (result !== undefined) this.answered += 1
      return result
    }
  }
}

describe('Parity per unknownKeys mode', () => {
  const corpus = [
    { name: 'valid', input: { id: '42', limit: '10', flag: 'true' }, expects: { id: 42, limit: 10, flag: true } },
    // An unknown key is an error only under reject; strip and keep take it through, so the expectation is per mode.
    { name: 'unknown key', input: { id: '42', limit: '10', sneaky: '1' }, expectsError: true, errorOnlyUnder: UnknownKeys.Reject },
    { name: 'missing required', input: { limit: '10' }, expectsError: true },
    { name: 'wrong type', input: { id: 'abc' }, expectsError: true },
    { name: 'extra whitespace value', input: { id: ' 42' }, expectsError: true }
  ]
  const schema = Type.Object({ id: Type.Integer(), limit: Type.Optional(Type.Integer()), flag: Type.Optional(Type.Boolean()) })

  const errorExpected = (tc: { expectsError?: boolean; errorOnlyUnder?: UnknownKeys }, mode: UnknownKeys): boolean =>
    tc.expectsError === true && (tc.errorOnlyUnder === undefined || tc.errorOnlyUnder === mode)

  for (const mode of [UnknownKeys.Reject, UnknownKeys.Strip, UnknownKeys.Keep] as const) {
    test(`unknownKeys: ${mode} - fast path parity with generic`, () => {
      const settings: Settings = { unknownKeys: mode, coerce: true, status: 422, maxErrors: 20, onInvalid: undefined }
      const cache = new ValidatorCache()
      const lookup = new CountingLookup()
      const genericChecker = new GenericPartChecker(settings, cache)
      const fastChecker = new FastPathPartChecker(genericChecker, lookup, settings, cache)
      for (const tc of corpus) {
        const request: PartRequest = { part: RequestPart.Query, schema, original: tc.input, artifactKey: QUERY_KEY, textValues: true }
        const genericResult = genericChecker.check(request)
        const fastResult = fastChecker.check(request)
        assert.deepStrictEqual(fastResult, genericResult, tc.name)
        assert.equal(JSON.stringify(fastResult.value), JSON.stringify(genericResult.value), tc.name)
        if (errorExpected(tc, mode)) assert.ok(genericResult.errors.length > 0, tc.name)
        else if ('expects' in tc) assert.deepEqual(genericResult.value, tc.expects, tc.name)
      }
    })
  }

  test('the hand-written prepare is actually used', () => {
    const settings: Settings = { unknownKeys: UnknownKeys.Reject, coerce: true, status: 422, maxErrors: 20, onInvalid: undefined }
    const cache = new ValidatorCache()
    const lookup = new CountingLookup()
    const fastChecker = new FastPathPartChecker(new GenericPartChecker(settings, cache), lookup, settings, cache)
    const schema = Type.Object({ id: Type.Integer(), limit: Type.Optional(Type.Integer()), flag: Type.Optional(Type.Boolean()) })
    for (const tc of corpus) fastChecker.check({ part: RequestPart.Query, schema, original: tc.input, artifactKey: QUERY_KEY, textValues: true })
    assert.ok(lookup.calls > 0)
    assert.ok(lookup.answered > 0)
  })
})

type CountedPart = readonly [method: string, pattern: string, part: RequestPart, schema: Parameters<typeof schemaFingerprint>[0]]

// Artifacts whose prepare only counts and falls back, so a test can prove the fast path was consulted.
function countingArtifacts(parts: readonly CountedPart[]) {
  let calls = 0
  const fingerprints: Record<string, string> = {}
  const prepare: Record<string, PrepareFn> = {}
  for (const [method, pattern, part, schema] of parts) {
    const key = artifactKey(routeKey(method, pattern), part)
    fingerprints[key] = schemaFingerprint(schema)
    prepare[key] = () => { calls += 1; return undefined }
  }
  return { artifacts: { fingerprints, prepare }, calls: () => calls }
}

describe('Kovex integration with fast path', () => {
  const itemParts: readonly CountedPart[] = [
    ['GET', '/items/:id', RequestPart.Params, item.params],
    ['GET', '/items/:id', RequestPart.Query, item.query]
  ]

  test('fast path is used for params with valid input', async () => {
    const counted = countingArtifacts(itemParts)
    const s = await start((a) => a.get('/items/:id', item, echoTypes).useArtifacts(counted.artifacts))
    try {
      const r = await s.get('/items/42?limit=10&flag=true')
      assert.equal(r.status, 200)
      assert.deepEqual(await r.json(), { id: ['number', 42], limit: ['number', 10], flag: ['boolean', true] })
      assert.ok(counted.calls() > 0)
    } finally {
      await s.stop()
    }
  })

  test('fast path handles unknownKeys: strip', async () => {
    const body = Type.Object({ user: Type.Object({ name: Type.String() }) })
    const counted = countingArtifacts([['POST', '/n', RequestPart.Body, body]])
    const payload = { user: { name: 'A', extra: 1 }, top: 2 }
    const s = await start((a) => a.post('/n', route({ body }), (ctx) => ({ got: ctx.body })).useArtifacts(counted.artifacts), { unknownKeys: 'strip' })
    try {
      const r = await s.post('/n', payload)
      assert.equal(r.status, 200)
      assert.deepEqual(await r.json(), { got: { user: { name: 'A' } } })
      assert.ok(counted.calls() > 0)
    } finally {
      await s.stop()
    }
  })

  // With coercion off, params and query skip the fast path: a compiled prepare coerces by construction.
  test('coerce: false does not consult the fast path for params', async () => {
    const counted = countingArtifacts(itemParts)
    const s = await start((a) => a.get('/items/:id', item, echoTypes).useArtifacts(counted.artifacts), { coerce: false })
    try {
      const r = await s.get('/items/42')
      assert.equal(r.status, 422)
      assert.equal(counted.calls(), 0)
    } finally {
      await s.stop()
    }
  })

  test('a fast path built for an earlier schema does not answer: an undeclared key is refused with 422', async () => {
    const builtBody = Type.Object({ name: Type.String(), extra: Type.String() })
    const currentBody = Type.Object({ name: Type.String() })
    const key = artifactKey(routeKey('POST', '/n'), RequestPart.Body)
    const passesBuiltShape: PrepareFn = (input) => input
    const s = await start((a) => a.post('/n', route({ body: currentBody }), () => 'ok').useArtifacts({
      fingerprints: { [key]: schemaFingerprint(builtBody) },
      prepare: { [key]: passesBuiltShape }
    }))
    try {
      const r = await s.post('/n', { name: 'A', extra: 'B' })
      assert.equal(r.status, 422)
    } finally {
      await s.stop()
    }
  })
})
// The fast-path key of a route's part must come from the route's own method, not the request's: a HEAD that arrives
// first must not disable the fast path of the GET route.
test('a HEAD request first does not disable the fast path of a GET route', async () => {
  const query = Type.Object({ n: Type.Number() })
  const key = artifactKey(routeKey('GET', '/n'), RequestPart.Query)
  let prepared = 0
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false })
  app.install(ContentNegotiation)
  app.install(Validation)
  app.get('/n', route({ query }), (ctx) => ({ n: ctx.query.n }))
  app.useArtifacts({
    fingerprints: { [key]: schemaFingerprint(query) },
    prepare: { [key]: () => { prepared += 1; return undefined } }
  })
  const { port } = await app.listen(0)
  try {
    await fetch(`http://127.0.0.1:${port}/n?n=1`, { method: 'HEAD' })
    await fetch(`http://127.0.0.1:${port}/n?n=1`)
    assert.equal(prepared, 2)
  } finally {
    await app.close()
  }
})
