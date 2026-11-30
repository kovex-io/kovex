import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { buildOpenApiDocument, type OpenApiSecuritySchemes } from '../src/openapi/document.ts'
import type { ErrorContract } from '../src/routing/error-contract.ts'
import { ProblemSchema } from '../src/support/errors/error-body.ts'
import type { RouteListing } from '../src/routing/route-table.ts'
import { Empty } from '../src/routing/spec.ts'
import { fileField } from '../src/plugins/forms/index.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'

describe('buildOpenApiDocument', () => {
  test('a body with a file field is documented as multipart/form-data with the file as binary', () => {
    const body = Type.Object({ avatar: fileField(), caption: Type.String() })
    const routes: RouteListing[] = [{ method: HttpMethod.POST, pattern: '/avatar', meta: { body } }]
    const content = buildOpenApiDocument(routes, { title: 'T', version: '1' }).paths['/avatar']?.post?.requestBody?.content
    assert.deepEqual(Object.keys(content ?? {}), ['multipart/form-data'])
    const schema = JSON.parse(JSON.stringify(content?.['multipart/form-data']?.schema))
    assert.deepEqual(schema.properties.avatar, { type: 'string', format: 'binary' })
    assert.deepEqual(schema.properties.caption, { type: 'string' })
    assert.deepEqual(schema.required, ['avatar', 'caption'])
  })

  test('an array of files is documented as multipart with binary items', () => {
    const body = Type.Object({ photos: Type.Array(fileField(), { maxItems: 3 }), caption: Type.String() })
    const routes: RouteListing[] = [{ method: HttpMethod.POST, pattern: '/photos', meta: { body } }]
    const document = buildOpenApiDocument(routes, { title: 'T', version: '1' })
    const content = document.paths['/photos']?.post?.requestBody?.content
    assert.deepEqual(Object.keys(content ?? {}), ['multipart/form-data'])
    const schema = JSON.parse(JSON.stringify(content?.['multipart/form-data']?.schema))
    assert.deepEqual(schema.properties.photos, { type: 'array', items: { type: 'string', format: 'binary' }, maxItems: 3 })
    assert.equal(JSON.stringify(document).includes('x-kovex-file'), false)
  })

  test('a body without a file field stays application/json', () => {
    const routes: RouteListing[] = [{ method: HttpMethod.POST, pattern: '/x', meta: { body: Type.Object({ a: Type.String() }) } }]
    const content = buildOpenApiDocument(routes, { title: 'T', version: '1' }).paths['/x']?.post?.requestBody?.content
    assert.deepEqual(Object.keys(content ?? {}), ['application/json'])
  })

  test('path parameters, query parameters, request body and responses are mapped correctly', () => {
    const routes: RouteListing[] = [
      {
        method: HttpMethod.GET,
        pattern: '/users/:id',
        meta: {
          summary: 'Get user',
          description: 'Retrieve a user by id',
          tags: ['Users'],
          operationId: 'getUser',
          params: Type.Object({ id: Type.String() }),
          query: Type.Object({ includeDetails: Type.Optional(Type.Boolean()) }),
          response: {
            200: Type.Object({ id: Type.String(), name: Type.String() }),
          },
        },
      },
      {
        method: HttpMethod.POST,
        pattern: '/users',
        meta: {
          summary: 'Create user',
          tags: ['Users'],
          operationId: 'createUser',
          body: Type.Object({ name: Type.String(), email: Type.String() }),
          response: {
            201: Type.Object({ id: Type.String() }),
          },
        },
      },
    ]

    const doc = buildOpenApiDocument(routes, { title: 'Test API', version: '1.0.0' })

    assert.equal(doc.openapi, '3.1.0')
    assert.equal(doc.info.title, 'Test API')
    assert.equal(doc.info.version, '1.0.0')

    const getUserPath = doc.paths['/users/{id}']
    assert.ok(getUserPath)
    assert.ok(getUserPath.get)
    assert.equal(getUserPath.get.summary, 'Get user')
    assert.equal(getUserPath.get.operationId, 'getUser')
    assert.deepEqual(getUserPath.get.tags, ['Users'])

    const pathParam = getUserPath.get.parameters?.find((p) => p.name === 'id')
    assert.ok(pathParam)
    assert.equal(pathParam.in, 'path')
    assert.equal(pathParam.required, true)

    const queryParam = getUserPath.get.parameters?.find((p) => p.name === 'includeDetails')
    assert.ok(queryParam)
    assert.equal(queryParam.in, 'query')
    assert.equal(queryParam.required, false)

    assert.ok(getUserPath.get.responses['200'])

    const createUserPath = doc.paths['/users']
    assert.ok(createUserPath)
    assert.ok(createUserPath.post)
    assert.ok(createUserPath.post.requestBody)
    assert.ok(createUserPath.post.requestBody.content['application/json'])
    assert.ok(createUserPath.post.responses['201'])
  })

  test('duplicate operationId throws an error', () => {
    const routes: RouteListing[] = [
      { method: HttpMethod.GET, pattern: '/a', meta: { operationId: 'sameId' } },
      { method: HttpMethod.GET, pattern: '/b', meta: { operationId: 'sameId' } },
    ]

    assert.throws(() => {
      buildOpenApiDocument(routes, { title: 'API', version: '1.0.0' })
    }, /operationId/)
  })

  test('routes without response get a default response', () => {
    const routes: RouteListing[] = [
      { method: HttpMethod.GET, pattern: '/ping', meta: {} },
    ]

    const doc = buildOpenApiDocument(routes, { title: 'API', version: '1.0.0' })
    assert.ok(doc.paths['/ping']?.get?.responses?.default)
  })
})

describe('buildOpenApiDocument catalogue and ordering', () => {
  const listing = (pattern: string, method: string = HttpMethod.GET): RouteListing => ({ method, pattern, meta: {} })

  test('paths come out in code-unit order under any locale (uppercase before lowercase, non-ASCII last)', () => {
    const doc = buildOpenApiDocument([listing('/alpha'), listing('/Zeta'), listing('/é')], { title: 'T', version: '1' })
    assert.deepEqual(Object.keys(doc.paths), ['/Zeta', '/alpha', '/é'])
  })

  test('route metadata of the wrong shape does not throw, and those fields are omitted', () => {
    const wrong: RouteListing = {
      method: HttpMethod.POST,
      pattern: '/x',
      meta: { summary: 5, tags: 'x', params: 'bad', query: 7, response: 7 }
    }
    const doc = buildOpenApiDocument([wrong], { title: 'T', version: '1' })
    const operation = doc.paths['/x']?.post
    assert.ok(operation)
    assert.equal(operation.summary, undefined)
    assert.equal(operation.tags, undefined)
    assert.equal(operation.parameters, undefined)
    assert.deepEqual(Object.keys(operation.responses), ['default'])
  })

  test('a duplicate operationId names the id in the error', () => {
    const twice: RouteListing[] = [
      { method: HttpMethod.GET, pattern: '/a', meta: { operationId: 'dup' } },
      { method: HttpMethod.GET, pattern: '/b', meta: { operationId: 'dup' } }
    ]
    assert.throws(() => buildOpenApiDocument(twice, { title: 'T', version: '1' }), /Duplicate operationId "dup"/)
  })

  test('a path parameter without a schema is documented as a required string', () => {
    const doc = buildOpenApiDocument([listing('/users/:id')], { title: 'T', version: '1' })
    assert.deepEqual(doc.paths['/users/{id}']?.get?.parameters, [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }])
  })

  test('a path parameter with a schema keeps its schema', () => {
    const route: RouteListing = { method: HttpMethod.GET, pattern: '/users/:id', meta: { params: Type.Object({ id: Type.Integer() }) } }
    const doc = buildOpenApiDocument([route], { title: 'T', version: '1' })
    assert.equal(doc.paths['/users/{id}']?.get?.parameters?.[0]?.schema.type, 'integer')
  })

  test('a wildcard segment becomes a named template parameter', () => {
    const doc = buildOpenApiDocument([listing('/files/*')], { title: 'T', version: '1' })
    assert.ok('/files/{wildcard}' in doc.paths)
    assert.deepEqual(doc.paths['/files/{wildcard}']?.get?.parameters, [{ name: 'wildcard', in: 'path', required: true, schema: { type: 'string' } }])
  })

  test('a params schema that types the wildcard gives the wildcard parameter its schema', () => {
    const route: RouteListing = { method: HttpMethod.GET, pattern: '/files/*', meta: { params: Type.Object({ wildcard: Type.Integer() }) } }
    const doc = buildOpenApiDocument([route], { title: 'T', version: '1' })
    assert.deepEqual(doc.paths['/files/{wildcard}']?.get?.parameters, [{ name: 'wildcard', in: 'path', required: true, schema: { type: 'integer' } }])
  })

  test('two routes with one operation id are refused with both routes named', () => {
    const twice: RouteListing[] = [
      { method: HttpMethod.GET, pattern: '/a', meta: { operationId: 'listUsers' } },
      { method: HttpMethod.GET, pattern: '/b', meta: { operationId: 'listUsers' } }
    ]
    assert.throws(() => buildOpenApiDocument(twice, { title: 'T', version: '1' }), /listUsers.*GET \/a.*GET \/b/s)
  })

  test('path and query parameters come from one mapping, with path always required', () => {
    const route: RouteListing = {
      method: HttpMethod.GET,
      pattern: '/u/:id',
      meta: {
        params: Type.Object({ id: Type.String() }),
        query: Type.Object({ page: Type.Integer(), q: Type.Optional(Type.String()) }, { required: ['page'] })
      }
    }
    const parameters = buildOpenApiDocument([route], { title: 'T', version: '1' }).paths['/u/{id}']?.get?.parameters ?? []
    assert.deepEqual(parameters.map((p) => [p.name, p.in, p.required]), [['id', 'path', true], ['page', 'query', true], ['q', 'query', false]])
  })

  test('hidden routes are left out', () => {
    const hidden: RouteListing = { method: HttpMethod.GET, pattern: '/secret', meta: { hidden: true } }
    assert.equal(buildOpenApiDocument([hidden, listing('/open')], { title: 'T', version: '1' }).paths['/secret'], undefined)
  })
})

describe('buildOpenApiDocument security', () => {
  const INFO = { title: 'T', version: '1' }
  const SCHEMES: OpenApiSecuritySchemes = {
    jwt: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    'api-key': { type: 'apiKey', in: 'header', name: 'x-api-key' }
  }
  const secured = (meta: Record<string, unknown> = {}): RouteListing => ({ method: HttpMethod.GET, pattern: '/me', meta: { auth: true, ...meta } })
  const open: RouteListing = { method: HttpMethod.GET, pattern: '/open', meta: {} }

  test('a route with auth: true lists every registered scheme as an alternative', () => {
    const doc = buildOpenApiDocument([secured()], INFO, { securitySchemes: SCHEMES })
    assert.deepEqual(doc.paths['/me']?.get?.security, [{ 'api-key': [] }, { jwt: [] }])
    assert.deepEqual(doc.components?.securitySchemes, SCHEMES)
  })

  test('a route without auth has no security', () => {
    const operation = buildOpenApiDocument([open], INFO, { securitySchemes: SCHEMES }).paths['/open']?.get
    assert.ok(operation)
    assert.equal(operation.security, undefined)
    assert.equal(operation.responses['401'], undefined)
  })

  test('an authenticated route has no 401 of its own: the Auth contribution supplies it', () => {
    const doc = buildOpenApiDocument([secured()], INFO, { securitySchemes: SCHEMES })
    assert.equal(doc.paths['/me']?.get?.responses['401'], undefined)
  })

  test('a declared 401 response is kept', () => {
    const declared = Type.Object({ title: Type.String() }, { description: 'No valid credential' })
    const doc = buildOpenApiDocument([secured({ response: { 401: declared } })], INFO, { securitySchemes: SCHEMES })
    assert.equal(doc.paths['/me']?.get?.responses['401']?.description, 'No valid credential')
  })

  test('without schemes the document is unchanged', () => {
    const routes = [secured(), open]
    assert.deepEqual(buildOpenApiDocument(routes, INFO, { securitySchemes: {} }), buildOpenApiDocument(routes, INFO))
    assert.equal(JSON.stringify(buildOpenApiDocument(routes, INFO, { securitySchemes: {} })), JSON.stringify(buildOpenApiDocument(routes, INFO)))
    assert.equal('components' in buildOpenApiDocument(routes, INFO), false)
  })
})

describe('buildOpenApiDocument error statuses', () => {
  const INFO = { title: 'T', version: '1' }
  const ERROR_REF = { $ref: '#/components/schemas/Error' }
  class UserNotFound extends Error {}
  const User = Type.Object({ id: Type.String() })
  const problemContract: ErrorContract = {
    appEntries: [],
    contributions: [],
    body: { schema: ProblemSchema, contentType: 'application/problem+json' }
  }
  const userRoute: RouteListing = {
    method: HttpMethod.GET,
    pattern: '/users/:id',
    meta: { response: { 200: User }, errors: [{ status: 404, when: UserNotFound, description: 'No such user' }] }
  }

  test('an operation lists its error statuses with a reference to the one error schema', () => {
    const doc = buildOpenApiDocument([userRoute], INFO, { errors: problemContract })
    const responses = doc.paths['/users/{id}']?.get?.responses
    assert.deepEqual(responses?.['404'], { description: 'No such user', content: { 'application/problem+json': { schema: ERROR_REF } } })
    assert.equal(responses?.['500']?.description, 'Internal Server Error')
    assert.deepEqual(Object.keys(responses ?? {}), ['200', '404', '500'])
    assert.deepEqual(doc.components?.schemas?.Error, ProblemSchema)
  })

  test('an app-defined error body is referenced as application/json', () => {
    const schema = Type.Object({ code: Type.String(), message: Type.String() })
    const contract: ErrorContract = { ...problemContract, body: { schema, contentType: 'application/json; charset=utf-8' } }
    const doc = buildOpenApiDocument([userRoute], INFO, { errors: contract })
    assert.deepEqual(doc.paths['/users/{id}']?.get?.responses['404']?.content, { 'application/json': { schema: ERROR_REF } })
    assert.deepEqual(doc.components?.schemas?.Error, schema)
  })

  test('a route without a response keeps the default response and gains its error statuses', () => {
    const plain: RouteListing = { method: HttpMethod.GET, pattern: '/plain', meta: {} }
    const responses = buildOpenApiDocument([plain], INFO, { errors: problemContract }).paths['/plain']?.get?.responses
    assert.deepEqual(responses?.default, { description: 'Default response' })
    assert.deepEqual(responses?.['500'], { description: 'Internal Server Error', content: { 'application/problem+json': { schema: ERROR_REF } } })
  })

  test('an error status also declared in response is documented as the error reply the server sends', () => {
    const declared: RouteListing = { ...userRoute, meta: { ...userRoute.meta, response: { 200: User, 404: ProblemSchema } } }
    const notFound = buildOpenApiDocument([declared], INFO, { errors: problemContract }).paths['/users/{id}']?.get?.responses['404']
    assert.deepEqual(notFound?.content, { 'application/problem+json': { schema: ERROR_REF } })
  })

  test('an Empty status is documented without content', () => {
    const removal: RouteListing = { method: HttpMethod.DELETE, pattern: '/users/:id', meta: { response: { 204: Empty } } }
    const responses = buildOpenApiDocument([removal], INFO).paths['/users/{id}']?.delete?.responses
    assert.deepEqual(responses?.['204'], { description: 'No Content' })
  })

  test('a contribution applies only to the routes it names', () => {
    const contract: ErrorContract = { ...problemContract, contributions: [{ status: 429 }, { status: 401, appliesTo: (route) => route.meta.auth === true }] }
    const open: RouteListing = { method: HttpMethod.GET, pattern: '/open', meta: {} }
    const responses = buildOpenApiDocument([open], INFO, { errors: contract }).paths['/open']?.get?.responses
    assert.equal(responses?.['429']?.description, 'Too Many Requests')
    assert.equal(responses?.['401'], undefined)
  })

  test('the error schema sits beside the security schemes', () => {
    const schemes: OpenApiSecuritySchemes = { jwt: { type: 'http', scheme: 'bearer' } }
    const doc = buildOpenApiDocument([userRoute], INFO, { securitySchemes: schemes, errors: problemContract })
    assert.deepEqual(doc.components, { securitySchemes: schemes, schemas: { Error: ProblemSchema } })
  })

  test('without an error contract the document has no error statuses and no schemas component', () => {
    const doc = buildOpenApiDocument([userRoute], INFO)
    assert.deepEqual(Object.keys(doc.paths['/users/{id}']?.get?.responses ?? {}), ['200'])
    assert.equal('components' in doc, false)
  })
})
