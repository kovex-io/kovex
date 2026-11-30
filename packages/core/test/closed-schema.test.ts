import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type as t, type TSchema } from 'typebox'
import { Compile } from 'typebox/compile'
import { closedSchema } from '../src/app/contract/closed-schema.ts'

const accepts = (schema: TSchema, value: unknown): boolean => Compile(closedSchema(schema)).Check(value)

describe('closedSchema', () => {
  test('an object refuses an undeclared property', () => {
    const User = t.Object({ id: t.String() })
    assert.equal(accepts(User, { id: '1' }), true)
    assert.equal(accepts(User, { id: '1', extra: true }), false)
  })

  test('a nested object and an array item do too', () => {
    const Page = t.Object({ owner: t.Object({ name: t.String() }), items: t.Array(t.Object({ id: t.String() })), pair: t.Tuple([t.Object({ a: t.String() })]) })
    const page = { owner: { name: 'a' }, items: [{ id: '1' }], pair: [{ a: 'x' }] }
    assert.equal(accepts(Page, page), true)
    assert.equal(accepts(Page, { ...page, owner: { name: 'a', hidden: 1 } }), false)
    assert.equal(accepts(Page, { ...page, items: [{ id: '1', hidden: 1 }] }), false)
    assert.equal(accepts(Page, { ...page, pair: [{ a: 'x', hidden: 1 }] }), false)
  })

  test('an optional property may be absent', () => {
    const User = t.Object({ id: t.String(), nick: t.Optional(t.String()) })
    assert.equal(accepts(User, { id: '1' }), true)
    assert.equal(accepts(User, { id: '1', nick: 'n' }), true)
  })

  test('an object that sets additionalProperties keeps its choice', () => {
    const Open = t.Object({ id: t.String() }, { additionalProperties: true })
    const Counted = t.Object({ id: t.String() }, { additionalProperties: t.Object({ n: t.Number() }) })
    assert.equal(accepts(Open, { id: '1', extra: true }), true)
    assert.equal(accepts(Counted, { id: '1', extra: { n: 1 } }), true)
    assert.equal(accepts(Counted, { id: '1', extra: { n: 1, hidden: 1 } }), false)
  })

  test('a Record keeps accepting any key', () => {
    const Scores = t.Record(t.String(), t.Object({ n: t.Number() }))
    assert.equal(accepts(Scores, { a: { n: 1 }, b: { n: 2 } }), true)
    assert.equal(accepts(Scores, { a: { n: 1, hidden: 1 } }), false)
  })

  test('an Intersect accepts the union of its members and refuses anything else', () => {
    const Both = t.Intersect([t.Object({ a: t.String() }), t.Object({ b: t.Object({ c: t.String() }) })])
    assert.equal(accepts(Both, { a: 'x', b: { c: 'y' } }), true)
    assert.equal(accepts(Both, { a: 'x', b: { c: 'y' }, extra: 1 }), false)
    assert.equal(accepts(Both, { a: 'x', b: { c: 'y', hidden: 1 } }), false)
  })

  test('a Union member refuses an undeclared property', () => {
    const Either = t.Union([t.Object({ a: t.String() }), t.Object({ b: t.String() })])
    assert.equal(accepts(Either, { a: 'x' }), true)
    assert.equal(accepts(Either, { b: 'x' }), true)
    assert.equal(accepts(Either, { a: 'x', extra: 1 }), false)
  })

  test('the input schema is not changed', () => {
    const User = t.Object({ id: t.String(), tags: t.Array(t.Object({ name: t.String() })) })
    const before = JSON.stringify(User)
    closedSchema(User)
    assert.equal(JSON.stringify(User), before)
    assert.equal(Compile(User).Check({ id: '1', tags: [{ name: 'a', extra: 1 }], extra: 1 }), true)
  })

  test('a definition used as an intersect member accepts the properties of the other members', () => {
    const Ext = t.Cyclic({ Base: t.Object({ a: t.String() }), Ext: t.Intersect([t.Ref('Base'), t.Object({ b: t.Number() })]) }, 'Ext')
    assert.equal(accepts(Ext, { a: 'x', b: 1 }), true)
    assert.equal(accepts(Ext, { a: 'x', b: 1, hidden: 1 }), false)
    const raw = { $defs: { Base: { type: 'object', properties: { a: { type: 'string' } } } }, allOf: [{ $ref: '#/$defs/Base' }, { type: 'object', properties: { b: { type: 'number' } } }] }
    assert.equal(accepts(raw, { a: 'x', b: 1 }), true)
    assert.equal(accepts(raw, { a: 'x', b: 1, hidden: 1 }), false)
  })

  test('a definition used both in an intersect and on its own still refuses extras on its own', () => {
    const Both = t.Cyclic({ Base: t.Object({ a: t.String() }), Ext: t.Object({ own: t.Ref('Base'), both: t.Intersect([t.Ref('Base'), t.Object({ b: t.Number() })]) }) }, 'Ext')
    assert.equal(accepts(Both, { own: { a: 'x' }, both: { a: 'x', b: 1 } }), true)
    assert.equal(accepts(Both, { own: { a: 'x', hidden: 1 }, both: { a: 'x', b: 1 } }), false)
    assert.equal(accepts(Both, { own: { a: 'x' }, both: { a: 'x', b: 1, hidden: 1 } }), false)
    const raw = { $defs: { Base: { type: 'object', properties: { a: { type: 'string' } } } }, type: 'object', properties: { own: { $ref: '#/$defs/Base' }, both: { allOf: [{ $ref: '#/$defs/Base' }, { type: 'object', properties: { b: { type: 'number' } } }] } } }
    assert.equal(accepts(raw, { own: { a: 'x' }, both: { a: 'x', b: 1 } }), true)
    assert.equal(accepts(raw, { own: { a: 'x', hidden: 1 }, both: { a: 'x', b: 1 } }), false)
  })

  test('a frozen schema is closed like any other', () => {
    const User = Object.freeze(t.Object({ id: t.String(), owner: Object.freeze(t.Object({ name: t.String() })) }))
    assert.equal(accepts(User, { id: '1', owner: { name: 'a' } }), true)
    assert.equal(accepts(User, { id: '1', owner: { name: 'a', hidden: 1 } }), false)
    assert.equal(accepts(User, { id: '1', owner: { name: 'a' }, hidden: 1 }), false)
  })

  const A = { type: 'object', properties: { a: { type: 'string' } }, required: ['a'] }
  const B = { type: 'object', properties: { b: { type: 'string' } }, required: ['b'] }
  const C = { type: 'object', properties: { c: { type: 'number' } }, required: ['c'] }
  const unionInIntersection = (keyword: 'anyOf' | 'oneOf'): TSchema => ({
    $defs: { A, B },
    allOf: [{ [keyword]: [{ $ref: '#/$defs/A' }, { $ref: '#/$defs/B' }] }, C]
  })

  function localRefs(node: unknown, found: string[] = []): string[] {
    if (Array.isArray(node)) for (const item of node) localRefs(item, found)
    else if (typeof node === 'object' && node !== null) {
      for (const [key, value] of Object.entries(node)) {
        if (key === '$ref' && typeof value === 'string') found.push(value)
        else localRefs(value, found)
      }
    }
    return found
  }

  const danglingRefs = (schema: TSchema): string[] => {
    const closed: { $defs?: Record<string, unknown> } = closedSchema(schema)
    const defined = new Set(Object.keys(closed.$defs ?? {}).map((name) => `#/$defs/${name}`))
    return localRefs(closed).filter((ref) => !defined.has(ref))
  }

  for (const keyword of ['anyOf', 'oneOf'] as const) {
    test(`an intersection whose member is a ${keyword} of references keeps every reference resolvable`, () => {
      const schema = unionInIntersection(keyword)
      assert.deepEqual(danglingRefs(schema), [])
      assert.equal(accepts(schema, { a: 'x', c: 1 }), true)
      assert.equal(accepts(schema, { b: 'y', c: 1 }), true)
      assert.equal(accepts(schema, { a: 'x', c: 1, hidden: 1 }), false)
    })
  }

  test('a definition used through a union inside an intersection is still closed when referenced on its own', () => {
    const schema = { $defs: { A, B }, type: 'object', required: ['alone', 'both'], properties: {
      alone: { $ref: '#/$defs/A' },
      both: { allOf: [{ anyOf: [{ $ref: '#/$defs/A' }, { $ref: '#/$defs/B' }] }, C] }
    } }
    assert.deepEqual(danglingRefs(schema), [])
    assert.equal(accepts(schema, { alone: { a: 'x' }, both: { a: 'x', c: 1 } }), true)
    assert.equal(accepts(schema, { alone: { a: 'x', hidden: 1 }, both: { a: 'x', c: 1 } }), false)
  })

  test('a definition that refers to itself through a union inside an intersection ends and resolves', () => {
    const Node = { allOf: [{ anyOf: [{ $ref: '#/$defs/Node' }, { type: 'null' }] }, { type: ['object', 'null'] }] }
    const schema = { $defs: { Node }, $ref: '#/$defs/Node' }
    assert.deepEqual(danglingRefs(schema), [])
  })
})
