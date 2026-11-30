import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { resolveDocsEnabled, DocsEnv, Docs } from '../src/plugins/docs/docs.ts'
import { ContentType } from '../src/support/http/media-type.ts'
import { HttpHeader } from '../src/support/http/http-header.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'
import { Kovex } from '../src/app/app.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { Auth, createApiKeyStrategy } from '../src/plugins/auth/auth.ts'
import { route } from '../src/routing/spec.ts'
import type { OpenApiDocument } from '../src/openapi/document.ts'
import { record } from '../../../test-support/values.ts'

describe('resolveDocsEnabled', () => {
  const table: Array<{ env?: string; option?: boolean; dev: boolean; expected: boolean }> = [
    { env: DocsEnv.On, option: false, dev: false, expected: true },
    { env: DocsEnv.Off, option: true, dev: true, expected: false },
    { env: 'invalid', option: true, dev: false, expected: true },
    { env: 'invalid', option: false, dev: true, expected: false },
    { option: true, dev: false, expected: true },
    { option: false, dev: true, expected: false },
    { dev: true, expected: true },
    { dev: false, expected: false },
  ]

  for (const row of table) {
    test(`env=${String(row.env)}, option=${String(row.option)}, dev=${row.dev} -> ${row.expected}`, () => {
      assert.equal(
        resolveDocsEnabled({
          env: row.env,
          option: row.option,
          dev: row.dev,
        }),
        row.expected
      )
    })
  }
})

describe('Docs plugin integration', () => {
  test('with docs off, no routes are added', () => {
    const app = new Kovex({ dev: false })
    app.install(Docs, { info: { title: 'Test', version: '1.0' }, enabled: false })
    assert.equal(app.routes().length, 0)
  })

  test('with docs on, /openapi.json and /docs are served', async () => {
    const app = new Kovex({ dev: true })
    app.install(Docs, { info: { title: 'Test API', version: '1.0' } })
    app.get('/users', () => [])

    const handler = app.handler()

    const responder = new RecordingResponder()
    await handler(rawRequest({ method: HttpMethod.GET, target: '/openapi.json' }), responder)
    assert.equal(responder.status, 200)
    const info = record(record(JSON.parse(String(responder.body))).info)
    assert.equal(info.title, 'Test API')
  })
})

describe('docs registration follows the enabled decision', () => {
  test('with docs off, no docs info is registered for the build to embed', () => {
    const app = new Kovex({ dev: false })
    app.install(Docs, { info: { title: 'Test', version: '1.0' }, enabled: false })
    assert.equal(app.docsInfo, undefined)
  })

  test('with docs on, the info is registered', () => {
    const app = new Kovex({ dev: true })
    app.install(Docs, { info: { title: 'Test', version: '1.0' } })
    assert.equal(app.docsInfo?.title, 'Test')
  })
})

describe('the docs page route', () => {
  test('GET /docs answers text/html with the pinned assets, through the handler', async () => {
    const app = new Kovex({ dev: true })
    app.install(Docs, { info: { title: 'Test API', version: '1.0' } })
    const responder = new RecordingResponder()
    await app.handler()(rawRequest({ method: HttpMethod.GET, target: '/docs' }), responder)
    const body = String(responder.body)
    assert.equal(responder.headers[HttpHeader.ContentType], ContentType.Html)
    assert.ok(body.startsWith('<!DOCTYPE html>'))
    assert.ok(body.includes('integrity="sha384-'))
  })
})

test('the docs plugin is named docs', () => {
  assert.equal(Docs.name, 'docs')
})

test('/openapi.json carries the security of an installed Auth plugin', async () => {
  const app = new Kovex({ dev: true })
  app.install(Auth, { strategies: [createApiKeyStrategy(new Map())] })
  app.install(Docs, { info: { title: 'Test API', version: '1.0' } })
  app.get('/me', route({ auth: true }), () => ({}))
  const responder = new RecordingResponder()
  await app.handler()(rawRequest({ method: HttpMethod.GET, target: '/openapi.json' }), responder)
  const document: OpenApiDocument = JSON.parse(String(responder.body))
  assert.deepEqual(document.paths['/me']?.get?.security, [{ 'api-key': [] }])
  const scheme = document.components?.securitySchemes?.['api-key']
  assert.equal(scheme?.type === 'apiKey' && scheme.name, 'x-api-key')
})


test('a secured route lists 401 from the Auth contribution, with the error schema', async () => {
  const app = new Kovex({ dev: true })
  app.install(Auth, { strategies: [createApiKeyStrategy(new Map())] })
  app.install(Docs, { info: { title: 'Test API', version: '1.0' } })
  app.get('/me', route({ auth: true }), () => ({}))
  app.get('/open', () => ({}))
  const responder = new RecordingResponder()
  await app.handler()(rawRequest({ method: HttpMethod.GET, target: '/openapi.json' }), responder)
  const document: OpenApiDocument = JSON.parse(String(responder.body))
  assert.deepEqual(document.paths['/me']?.get?.responses['401'], {
    description: 'Unauthorized',
    content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Error' } } }
  })
  assert.equal(document.paths['/open']?.get?.responses['401'], undefined)
  assert.equal(record(document.components?.schemas?.Error).type, 'object')
})
