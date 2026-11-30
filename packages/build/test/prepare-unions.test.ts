import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { generatePrepare } from '../src/validators/prepare.ts'
import { runPrepare } from './helpers/run-prepare.ts'


describe('literal unions of strings act like an enum', () => {
  const schema = Type.Object({ status: Type.Union([Type.Literal('draft'), Type.Literal('published')]) })

  test('a listed literal is accepted', () => {
    const result = generatePrepare(schema, { coerce: false })
    assert.equal(result.ok, true)
    assert.equal(runPrepare(result.ok ? result.code : '', { status: 'published' })?.status, 'published')
  })

  test('an unlisted value is refused', () => {
    const result = generatePrepare(schema, { coerce: false })
    assert.equal(result.ok, true)
    assert.equal(runPrepare(result.ok ? result.code : '', { status: 'deleted' }), undefined)
  })
})

describe('nullable scalars', () => {
  const schema = Type.Object({ nickname: Type.Union([Type.String(), Type.Null()]) })

  test('null and a string are both accepted, and the value is kept', () => {
    const result = generatePrepare(schema, { coerce: false })
    assert.equal(result.ok, true)
    assert.equal(runPrepare(result.ok ? result.code : '', { nickname: null })?.nickname, null)
    assert.equal(runPrepare(result.ok ? result.code : '', { nickname: 'bo' })?.nickname, 'bo')
  })

  test('a number is refused', () => {
    const result = generatePrepare(schema, { coerce: false })
    assert.equal(result.ok, true)
    assert.equal(runPrepare(result.ok ? result.code : '', { nickname: 5 }), undefined)
  })
})

describe('shapes that stay on the generic path', () => {
  test('a union of objects tagged by a shared literal is on the fast path, and dispatches on the tag', () => {
    const schema = Type.Object({ payload: Type.Union([Type.Object({ kind: Type.Literal('a'), x: Type.Integer() }), Type.Object({ kind: Type.Literal('b'), y: Type.String() })]) })
    const result = generatePrepare(schema, { coerce: false })
    assert.equal(result.ok, true)
    const code = result.ok ? result.code : ''
    assert.deepEqual(JSON.parse(JSON.stringify(runPrepare(code, { payload: { kind: 'a', x: 1 } })?.payload)), { kind: 'a', x: 1 })
    assert.deepEqual(JSON.parse(JSON.stringify(runPrepare(code, { payload: { kind: 'b', y: 'z' } })?.payload)), { kind: 'b', y: 'z' })
  })

  test('a tagged union refuses a key its branch does not declare, an unknown tag, and a wrong type', () => {
    const schema = Type.Object({ payload: Type.Union([Type.Object({ kind: Type.Literal('a'), x: Type.Integer() }), Type.Object({ kind: Type.Literal('b'), y: Type.String() })]) })
    const result = generatePrepare(schema, { coerce: false })
    const code = result.ok ? result.code : ''
    assert.equal(runPrepare(code, { payload: { kind: 'a', y: 'z' } }), undefined)
    assert.equal(runPrepare(code, { payload: { kind: 'c' } }), undefined)
    assert.equal(runPrepare(code, { payload: { kind: 'b', y: 1 } }), undefined)
  })

  test('a union of objects with no shared literal tag has no fast path and says why', () => {
    const schema = Type.Object({ payload: Type.Union([Type.Object({ x: Type.Integer() }), Type.Object({ y: Type.String() })]) })
    const result = generatePrepare(schema, { coerce: false })
    assert.equal(result.ok, false)
    assert.match(result.ok ? '' : result.reason, /union/)
  })

  test('a numeric literal union is supported on the fast path', () => {
    const result = generatePrepare(Type.Object({ level: Type.Union([Type.Literal(1), Type.Literal(2)]) }), { coerce: false })
    assert.equal(result.ok, true)
    assert.equal(runPrepare(result.ok ? result.code : '', { level: 1 })?.level, 1)
    assert.equal(runPrepare(result.ok ? result.code : '', { level: 3 }), undefined)
  })
})

describe('numeric literals on the query path fall back, with a reason', () => {
  test('a numeric literal union with coerce true has no fast path and says why', () => {
    const result = generatePrepare(Type.Object({ level: Type.Union([Type.Literal(1), Type.Literal(2)]) }), { coerce: true })
    assert.equal(result.ok, false)
    assert.match(result.ok ? '' : result.reason, /numeric/)
  })

  test('a numeric enum is fast-path for a body and refused for a query', () => {
    const numericEnum = Type.Object({ n: Type.Unsafe({ enum: [1, 2, 3] }) })
    assert.equal(generatePrepare(numericEnum, { coerce: false }).ok, true)
    const query = generatePrepare(numericEnum, { coerce: true })
    assert.equal(query.ok, false)
    assert.match(query.ok ? '' : query.reason, /numeric/)
  })

  test('a union that mixes string and number literals is refused', () => {
    const mixed = Type.Object({ v: Type.Union([Type.Literal('a'), Type.Literal(1)]) })
    const result = generatePrepare(mixed, { coerce: false })
    assert.equal(result.ok, false)
    assert.match(result.ok ? '' : result.reason, /mixes/)
  })
})
