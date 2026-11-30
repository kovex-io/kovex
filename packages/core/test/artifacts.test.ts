import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, createLogger, route, t } from '../src/index.ts'
import { routeKey } from '../src/internal.ts'
import { Validation } from '../src/plugins/validation/index.ts'
import { schemaFingerprint, artifactKey, ArtifactStore } from '../src/app/artifacts.ts'
import type { RouteListing } from '../src/index.ts'

describe('schemaFingerprint', () => {
  test('ignores key order and is stable', () => {
    const a = { a: 1, b: 2 }
    const b = { b: 2, a: 1 }
    const c = { a: 1, b: 3 }

    assert.equal(schemaFingerprint(a), schemaFingerprint(b))
    assert.notEqual(schemaFingerprint(a), schemaFingerprint(c))
    assert.match(schemaFingerprint(a), /^[0-9a-f]{64}$/)
  })

  test('a TypeBox schema fingerprints equal to its JSON.parse(JSON.stringify(...)) copy', () => {
    const schema = t.Object({ name: t.String(), age: t.Integer() })
    const copy = JSON.parse(JSON.stringify(schema))
    assert.equal(schemaFingerprint(schema), schemaFingerprint(copy))
  })

  test('fingerprint is the same when a sub-schema object is shared and when it is copied', () => {
    const shared = { type: 'string' }
    const schemaWithShared = {
      a: shared,
      b: shared
    }
    const schemaWithCopies = {
      a: { type: 'string' },
      b: { type: 'string' }
    }

    assert.equal(schemaFingerprint(schemaWithShared), schemaFingerprint(schemaWithCopies))
  })

  test('fingerprint is independent of key order at every depth', () => {
    const a = { outer: { b: 1, a: 2 } }
    const b = { outer: { a: 2, b: 1 } }
    const c = { outer: { a: 3, b: 1 } }

    assert.equal(schemaFingerprint(a), schemaFingerprint(b))
    assert.notEqual(schemaFingerprint(a), schemaFingerprint(c))
  })

  test('a cyclic schema does not hang', () => {
    const schema: Record<string, unknown> = { name: 'cyclic' }
    schema.self = schema

    const fp = schemaFingerprint(schema)
    assert.match(fp, /^[0-9a-f]{64}$/)
  })
})

describe('artifactKey', () => {
  test('joins route key and part with #', () => {
    assert.equal(artifactKey('POST /users', 'body'), 'POST /users#body')
    assert.equal(artifactKey('GET /users/:id', 'params'), 'GET /users/:id#params')
  })
})

describe('compareArtifacts', () => {
  const SCHEMA_PARTS = ['params', 'query', 'body'] as const

  function buildFingerprints(routes: RouteListing[], overrides: Record<string, unknown> = {}): Record<string, string> {
    const fps: Record<string, string> = {}
    for (const r of routes) {
      const key = routeKey(r.method, r.pattern)
      for (const part of SCHEMA_PARTS) {
        const schema = (overrides[artifactKey(key, part)] ?? r.meta[part])
        if (schema !== undefined) {
          fps[artifactKey(key, part)] = schemaFingerprint(schema)
        }
      }
    }
    return fps
  }

  test('strict listen fails for a runtime route missing from the build', async () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })
    app.install(Validation)
    app.get('/a/:id', route({ params: t.Object({ id: t.Integer() }) }), () => 'ok')
    app.get('/b/:id', route({ params: t.Object({ id: t.Integer() }) }), () => 'ok')

    const buildRoutes = app.routes().filter(r => r.pattern === '/a/:id')
    const fps = buildFingerprints(buildRoutes)
    app.useArtifacts({ fingerprints: fps, prepare: {} }, { strict: true })

    await assert.rejects(app.listen(0), /GET \/b\/:id#params is declared at runtime but was not in the build/)
    await app.close()
  })

  test('strict listen fails for a changed schema', async () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })
    app.install(Validation)
    app.get('/a/:id', route({ params: t.Object({ id: t.Integer() }) }), () => 'ok')

    const buildRoutes = app.routes()
    const fps = buildFingerprints(buildRoutes, {
      'GET /a/:id#params': t.Object({ id: t.String() }) // changed schema
    })
    app.useArtifacts({ fingerprints: fps, prepare: {} }, { strict: true })

    await assert.rejects(app.listen(0), /GET \/a\/:id#params has a different schema than at build time/)
    await app.close()
  })

  test('strict listen fails for a route removed since the build', async () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })
    app.install(Validation)
    app.get('/a/:id', route({ params: t.Object({ id: t.Integer() }) }), () => 'ok')

    const buildRoutes = app.routes()
    buildRoutes.push({
      method: 'GET',
      pattern: '/removed',
      meta: { params: t.Object({ id: t.Integer() }) }
    })
    const fps = buildFingerprints(buildRoutes)
    app.useArtifacts({ fingerprints: fps, prepare: {} }, { strict: true })

    await assert.rejects(app.listen(0), /GET \/removed#params was in the build but is no longer declared/)
    await app.close()
  })

  test('strict listen succeeds when fingerprints match exactly', async () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })
    app.install(Validation)
    app.get('/a/:id', route({ params: t.Object({ id: t.Integer() }) }), () => 'ok')

    const buildRoutes = app.routes()
    const fps = buildFingerprints(buildRoutes)
    app.useArtifacts({ fingerprints: fps, prepare: {} }, { strict: true })

    await app.listen(0)
    await app.close()
  })

  test('non-strict never throws even with mismatching fingerprints', async () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })
    app.install(Validation)
    app.get('/a/:id', route({ params: t.Object({ id: t.Integer() }) }), () => 'ok')

    const buildRoutes = app.routes()
    const fps = buildFingerprints(buildRoutes, {
      'GET /a/:id#params': t.Object({ id: t.String() }) // changed schema
    })
    const store = new ArtifactStore()
    store.use({ fingerprints: fps, prepare: {} }, { strict: false })

    await app.listen(0)
    await app.close()
  })
})

describe('ArtifactStore', () => {
  test('prepare returns undefined for unknown key', () => {
    const store = new ArtifactStore()
    store.use({ fingerprints: {}, prepare: {} })
    assert.equal(store.prepare('UNKNOWN#body'), undefined)
  })

  test('prepare returns the function for known key', () => {
    const fn = (input: unknown) => input
    const store = new ArtifactStore()
    store.use({ fingerprints: {}, prepare: { 'GET /a/:id#params': fn } })
    assert.equal(store.prepare('GET /a/:id#params'), fn)
  })

  test('fingerprints returns the fingerprints record', () => {
    const store = new ArtifactStore()
    store.use({ fingerprints: { 'GET /a/:id#params': 'abc' }, prepare: {} })
    assert.deepEqual(store.fingerprints(), { 'GET /a/:id#params': 'abc' })
  })

  test('strict is false by default', () => {
    const store = new ArtifactStore()
    store.use({ fingerprints: {}, prepare: {} })
    assert.equal(store.strict, false)
  })

  test('strict is true when option is passed', () => {
    const store = new ArtifactStore()
    store.use({ fingerprints: {}, prepare: {} }, { strict: true })
    assert.equal(store.strict, true)
  })
})

describe('Kovex artifacts integration', () => {
  test('useArtifacts after listen throws', async () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })
    app.install(Validation)
    app.get('/a', () => 'ok')
    await app.listen(0)

    await assert.rejects(
      async () => app.useArtifacts({ fingerprints: {}, prepare: {} }, { strict: true }),
      /Cannot modify Kovex after handler\(\) or listen\(\)/
    )

    await app.close()
  })
})
describe('ArtifactStore openapi lookup', () => {
  test('openapi() is undefined when the artifacts carry no document', () => {
    const store = new ArtifactStore()
    store.use({ fingerprints: {}, prepare: {} })
    assert.equal(store.openapi(), undefined)
  })
})
