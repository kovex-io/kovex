import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, createLogger, route, t, Controller, Get } from '@kovex/core'
import { routeKey } from '@kovex/core/internal'
import { collectManifest } from '@kovex/build'
import { present } from '../../../test-support/values.ts'

describe('routeKey', () => {
  test('upper-cases the method and keeps the pattern', () => {
    assert.equal(routeKey('post', '/users/:id'), 'POST /users/:id')
  })
})

describe('collectManifest', () => {
  test('lists every route with only its declared schemas, in params/query/body order', () => {
    const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
    app.get('/a', () => 'ok')
    app.post('/b/:id', route({
      body: t.Object({ n: t.Integer() }),
      params: t.Object({ id: t.Integer() })
    }), () => 'ok')

    const manifest = collectManifest(app)

    assert.equal(manifest.version, 1)
    assert.equal(manifest.routes.length, 2)
    assert.ok(manifest.routes[1])

    assert.deepEqual(manifest.routes[0], {
      key: 'GET /a',
      method: 'GET',
      pattern: '/a',
      schemas: []
    })

    assert.deepEqual(manifest.routes[1].schemas.map(s => s.part), ['params', 'body'])
  })

  test('schemas survive a JSON round trip', () => {
    const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
    app.get('/a', route({
      query: t.Object({ q: t.String() })
    }), () => 'ok')

    const manifest = collectManifest(app)
    const roundTrip = JSON.parse(JSON.stringify(manifest))

    assert.deepEqual(roundTrip, manifest)
  })

  test('carries operationId from controller routes', () => {
    @Controller('/u')
    class UserController {
      @Get('/')
      list() { return [] }
    }

    const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
    app.controllers([UserController])

    const manifest = collectManifest(app)

    const listRoute = manifest.routes.find(r => r.pattern === '/u' && r.method === 'GET')
    assert.equal(present(listRoute).operationId, 'UserController.list')
  })
})