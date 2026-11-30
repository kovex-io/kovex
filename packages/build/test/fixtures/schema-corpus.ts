import { Type, type TSchema } from 'typebox'
import { RequestPart, UnknownKeys, type Settings } from '../../../core/src/plugins/validation/validation.ts'
import { fileField } from '../../../core/src/plugins/forms/index.ts'

// The same settings the Validation plugin uses by default; every corpus entry is judged under them.
const UNPROCESSABLE = 422
const MAX_ERRORS = 20

export const CORPUS_SETTINGS: Settings = {
  unknownKeys: UnknownKeys.Reject,
  coerce: true,
  status: UNPROCESSABLE,
  maxErrors: MAX_ERRORS,
  onInvalid: undefined
}

export interface CorpusEntry {
  readonly name: string
  readonly part: RequestPart
  readonly schema: TSchema
  readonly valid: readonly unknown[]
  readonly invalid: readonly unknown[]
}

const PRICE_MAX = 1000
const LEVELS = [1, 2, 3] as const
const PAGE_LIMIT_MAX = 100
const SLUG_PATTERN = '^[a-z0-9-]+$'
const CODE_PATTERN = '^[A-Z]{3}$'
const UUID = '3f2b8c1e-6a4d-4e0b-9a51-2c7d9e8f1a30'

// Raw JSON Schema for the shapes TypeBox builds only through helpers we do not want to depend on.
const sharedRefSchema = Type.Unsafe({
  type: 'object',
  properties: { billing: { $ref: '#/$defs/Address' }, shipping: { $ref: '#/$defs/Address' } },
  required: ['billing', 'shipping'],
  $defs: { Address: { type: 'object', properties: { city: { type: 'string' } }, required: ['city'] } }
})

// A recursive definition: the fast path must refuse it with a reason, never recurse.
const recursiveTreeSchema = Type.Unsafe({
  type: 'object',
  properties: { value: { type: 'integer' }, child: { $ref: '#/$defs/Node' } },
  $defs: { Node: { type: 'object', properties: { value: { type: 'integer' }, child: { $ref: '#/$defs/Node' } } } }
})

export const SCHEMA_CORPUS: readonly CorpusEntry[] = [
  { name: 'user', part: RequestPart.Body, schema: Type.Object({ name: Type.String({ minLength: 1 }), email: Type.String({ format: 'email' }) }),
    valid: [{ name: 'Bo', email: 'bo@example.com' }, { name: 'Ann', email: 'ann@x.io' }], invalid: [{ name: '', email: 'bo@example.com' }, { name: 'Bo', email: 'not-an-email' }] },
  { name: 'keys given out of schema order', part: RequestPart.Body, schema: Type.Object({ a: Type.String(), b: Type.Integer(), c: Type.Optional(Type.Object({ x: Type.String(), y: Type.Integer() })) }),
    valid: [{ b: 1, a: 'x' }, { c: { y: 2, x: 'z' }, b: 1, a: 'x' }], invalid: [{ b: 'one', a: 'x' }, { b: 1 }] },
  { name: 'address nested', part: RequestPart.Body, schema: Type.Object({ street: Type.String(), geo: Type.Object({ lat: Type.Number(), lng: Type.Number() }) }),
    valid: [{ street: 'Main', geo: { lat: 1.5, lng: -2 } }, { street: 'Elm', geo: { lat: 0, lng: 0 } }], invalid: [{ street: 'Main', geo: { lat: 'x', lng: 0 } }, { street: 'Main' }] },
  { name: 'order with item array', part: RequestPart.Body, schema: Type.Object({ id: Type.Integer(), items: Type.Array(Type.Object({ sku: Type.String(), qty: Type.Integer({ minimum: 1 }) }), { minItems: 1 }) }),
    valid: [{ id: 1, items: [{ sku: 'a', qty: 2 }] }, { id: 2, items: [{ sku: 'a', qty: 1 }, { sku: 'b', qty: 3 }] }], invalid: [{ id: 1, items: [] }, { id: 1, items: [{ sku: 'a', qty: 0 }] }] },
  { name: 'array of strings with maxItems', part: RequestPart.Body, schema: Type.Object({ tags: Type.Array(Type.String(), { maxItems: 3 }) }),
    valid: [{ tags: [] }, { tags: ['a', 'b', 'c'] }], invalid: [{ tags: ['a', 'b', 'c', 'd'] }, { tags: [1] }] },
  { name: 'nullable string', part: RequestPart.Body, schema: Type.Object({ nickname: Type.Union([Type.String(), Type.Null()]) }),
    valid: [{ nickname: 'bo' }, { nickname: null }], invalid: [{ nickname: 5 }, {}] },
  { name: 'optional nested object', part: RequestPart.Body, schema: Type.Object({ profile: Type.Optional(Type.Object({ bio: Type.String() })) }),
    valid: [{}, { profile: { bio: 'hi' } }], invalid: [{ profile: {} }, { profile: { bio: 3 } }] },
  { name: 'closed object (additionalProperties false)', part: RequestPart.Body, schema: Type.Object({ a: Type.String() }, { additionalProperties: false }),
    valid: [{ a: 'x' }, { a: '' }], invalid: [{ a: 'x', b: 1 }, { a: 1 }] },
  { name: 'open object (additionalProperties true)', part: RequestPart.Body, schema: Type.Object({ a: Type.String() }, { additionalProperties: true }),
    valid: [{ a: 'x' }, { a: 'x', extra: 1 }], invalid: [{ a: 1 }, {}] },
  { name: 'shared $ref definition', part: RequestPart.Body, schema: sharedRefSchema,
    valid: [{ billing: { city: 'A' }, shipping: { city: 'B' } }, { billing: { city: 'A' }, shipping: { city: 'A' } }], invalid: [{ billing: { city: 'A' } }, { billing: { city: 1 }, shipping: { city: 'B' } }] },
  { name: 'recursive tree (generic only)', part: RequestPart.Body, schema: recursiveTreeSchema,
    valid: [{ value: 1, child: { value: 2 } }, { value: 3, child: { value: 4, child: { value: 5 } } }], invalid: [{ value: 'x' }, { value: 1, child: { value: 'y' } }] },
  { name: 'uuid format', part: RequestPart.Body, schema: Type.Object({ id: Type.String({ format: 'uuid' }) }),
    valid: [{ id: UUID }, { id: '00000000-0000-4000-8000-000000000000' }], invalid: [{ id: 'nope' }, { id: 7 }] },
  { name: 'date-time format', part: RequestPart.Body, schema: Type.Object({ at: Type.String({ format: 'date-time' }) }),
    valid: [{ at: '2026-11-11T10:00:00Z' }, { at: '2026-01-01T00:00:00.000+07:00' }], invalid: [{ at: 'yesterday' }, { at: 20261111 }] },
  { name: 'numeric bounds', part: RequestPart.Body, schema: Type.Object({ price: Type.Number({ minimum: 0, maximum: PRICE_MAX }), qty: Type.Integer({ minimum: 1 }) }),
    valid: [{ price: 0, qty: 1 }, { price: PRICE_MAX, qty: 9 }], invalid: [{ price: -1, qty: 1 }, { price: 1, qty: 0 }] },
  { name: 'string pattern', part: RequestPart.Body, schema: Type.Object({ code: Type.String({ pattern: CODE_PATTERN }) }),
    valid: [{ code: 'ABC' }, { code: 'XYZ' }], invalid: [{ code: 'abc' }, { code: 'ABCD' }] },
  { name: 'boolean flags', part: RequestPart.Body, schema: Type.Object({ active: Type.Boolean(), admin: Type.Optional(Type.Boolean()) }),
    valid: [{ active: true }, { active: false, admin: true }], invalid: [{ active: 'true' }, { admin: true }] },
  { name: 'union of string literals', part: RequestPart.Body, schema: Type.Object({ status: Type.Union([Type.Literal('draft'), Type.Literal('published'), Type.Literal('archived')]) }),
    valid: [{ status: 'draft' }, { status: 'archived' }], invalid: [{ status: 'deleted' }, { status: 1 }] },
  { name: 'union of objects', part: RequestPart.Body, schema: Type.Object({ payload: Type.Union([Type.Object({ kind: Type.Literal('a'), x: Type.Integer() }), Type.Object({ kind: Type.Literal('b'), y: Type.String() })]) }),
    valid: [{ payload: { kind: 'a', x: 1 } }, { payload: { kind: 'b', y: 'z' } }], invalid: [{ payload: { kind: 'a', y: 'z' } }, { payload: { kind: 'c' } }] },
  { name: 'matrix (array of arrays)', part: RequestPart.Body, schema: Type.Object({ matrix: Type.Array(Type.Array(Type.Number())) }),
    valid: [{ matrix: [] }, { matrix: [[1, 2], [3]] }], invalid: [{ matrix: [['a']] }, { matrix: [1] }] },
  { name: 'unique integer array', part: RequestPart.Body, schema: Type.Object({ ids: Type.Array(Type.Integer(), { uniqueItems: true, minItems: 1 }) }),
    valid: [{ ids: [1] }, { ids: [1, 2, 3] }], invalid: [{ ids: [1, 1] }, { ids: [] }] },
  { name: 'const literals', part: RequestPart.Body, schema: Type.Object({ version: Type.Literal(1), type: Type.Literal('user') }),
    valid: [{ version: 1, type: 'user' }, { type: 'user', version: 1 }], invalid: [{ version: 2, type: 'user' }, { version: 1, type: 'admin' }] },
  { name: 'union of numeric literals', part: RequestPart.Body, schema: Type.Object({ level: Type.Union(LEVELS.map((level) => Type.Literal(level))) }),
    valid: [{ level: 1 }, { level: 3 }], invalid: [{ level: 4 }, { level: '1' }] },
  { name: 'deeply optional nesting', part: RequestPart.Body, schema: Type.Object({ a: Type.Optional(Type.Object({ b: Type.Optional(Type.Object({ c: Type.String() })) })) }),
    valid: [{}, { a: {} }, { a: { b: { c: 'x' } } }], invalid: [{ a: { b: {} } }, { a: { b: { c: 1 } } }] },
  { name: 'record of numbers', part: RequestPart.Body, schema: Type.Record(Type.String(), Type.Number()),
    valid: [{}, { a: 1, b: 2.5 }], invalid: [{ a: 'x' }, { a: null }] },
  { name: 'property named constructor', part: RequestPart.Body, schema: Type.Object({ constructor: Type.String() }),
    valid: [{ constructor: 'x' }, { constructor: '' }], invalid: [{ constructor: 1 }, {}] },
  { name: 'empty object', part: RequestPart.Body, schema: Type.Object({}),
    valid: [{}, Object.create(null)], invalid: [{ a: 1 }, { a: { b: 2 } }] },
  { name: 'string length bounds', part: RequestPart.Body, schema: Type.Object({ name: Type.String({ minLength: 2, maxLength: 5 }) }),
    valid: [{ name: 'ab' }, { name: 'abcde' }], invalid: [{ name: 'a' }, { name: 'abcdef' }] },
  { name: 'number accepts decimals, not strings', part: RequestPart.Body, schema: Type.Object({ n: Type.Number() }),
    valid: [{ n: 1.5 }, { n: -2 }], invalid: [{ n: '1.5' }, { n: null }] },
  { name: 'file field', part: RequestPart.Body, schema: Type.Object({ avatar: fileField({ maxBytes: 100 }), caption: Type.String() }),
    valid: [{ avatar: { filename: 'a.png', contentType: 'image/png', size: 3, data: Buffer.from('abc') }, caption: 'x' }, { avatar: { filename: 'e.txt', contentType: 'text/plain', size: 0, data: Buffer.alloc(0) }, caption: '' }],
    invalid: [{ avatar: { filename: 'a.png', contentType: 'image/png', size: 101, data: Buffer.alloc(101) }, caption: 'x' }, { caption: 'x' },
      { avatar: { filename: 'a.png', contentType: 'image/png', size: 1, data: 'A' }, caption: 'x' },
      { avatar: { filename: 'a.png', contentType: 'image/png', size: 1, data: { evil: true } }, caption: 'x' },
      { avatar: { filename: 'a.png', contentType: 'image/png', size: 2, data: Buffer.from('a') }, caption: 'x' }] },
  { name: 'pagination query', part: RequestPart.Query, schema: Type.Object({ limit: Type.Optional(Type.Integer({ minimum: 1, maximum: PAGE_LIMIT_MAX })), offset: Type.Optional(Type.Integer({ minimum: 0 })) }),
    valid: [{ limit: '10', offset: '0' }, {}], invalid: [{ limit: '0' }, { limit: 'abc' }] },
  { name: 'canonical numbers only in query', part: RequestPart.Query, schema: Type.Object({ n: Type.Integer() }),
    valid: [{ n: '7' }, { n: '-3' }], invalid: [{ n: '007' }, { n: '1e3' }, { n: '+5' }] },
  { name: 'search query', part: RequestPart.Query, schema: Type.Object({ q: Type.String({ minLength: 1 }), active: Type.Optional(Type.Boolean()) }),
    valid: [{ q: 'x', active: 'true' }, { q: 'y' }], invalid: [{}, { q: 'x', active: 'maybe' }] },
  { name: 'sort enum query', part: RequestPart.Query, schema: Type.Object({ sort: Type.Optional(Type.Union([Type.Literal('asc'), Type.Literal('desc')])) }),
    valid: [{ sort: 'asc' }, {}], invalid: [{ sort: 'up' }, { sort: '' }] },
  { name: 'repeated query key as array', part: RequestPart.Query, schema: Type.Object({ ids: Type.Array(Type.Integer()) }),
    valid: [{ ids: ['1', '2'] }, { ids: [] }], invalid: [{ ids: ['x'] }, { ids: ['1.5'] }] },
  { name: 'integer path parameter', part: RequestPart.Params, schema: Type.Object({ id: Type.Integer({ minimum: 1 }) }),
    valid: [{ id: '7' }, { id: '1' }], invalid: [{ id: '0' }, { id: 'abc' }] },
  { name: 'slug path parameter', part: RequestPart.Params, schema: Type.Object({ slug: Type.String({ pattern: SLUG_PATTERN }) }),
    valid: [{ slug: 'my-post-1' }, { slug: 'a' }], invalid: [{ slug: 'My Post' }, { slug: '' }] },
  { name: 'two path parameters', part: RequestPart.Params, schema: Type.Object({ orgId: Type.Integer(), userId: Type.Integer() }),
    valid: [{ orgId: '1', userId: '2' }, { orgId: '10', userId: '0' }], invalid: [{ orgId: '1' }, { orgId: 'x', userId: '2' }] }
]
