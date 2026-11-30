import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { generatePrepare } from '../src/validators/prepare.ts'
import { runPrepare } from './helpers/run-prepare.ts'
import { records } from '../../../test-support/values.ts'


describe('arrays of scalars on the fast path', () => {
  test('a query array of integers is coerced element by element', () => {
    const result = generatePrepare(Type.Object({ ids: Type.Array(Type.Integer()) }), { coerce: true })
    assert.equal(result.ok, true)
    const output = runPrepare(result.ok ? result.code : '', { ids: ['1', '22'] })
    assert.deepEqual(output?.ids, [1, 22])
  })

  test('a body array of integers keeps JSON numbers and refuses strings', () => {
    const result = generatePrepare(Type.Object({ ids: Type.Array(Type.Integer()) }), { coerce: false })
    assert.equal(result.ok, true)
    assert.deepEqual(runPrepare(result.ok ? result.code : '', { ids: [1, 2] })?.ids, [1, 2])
    assert.equal(runPrepare(result.ok ? result.code : '', { ids: ['1'] }), undefined)
  })

  test('an empty array is accepted', () => {
    const result = generatePrepare(Type.Object({ tags: Type.Array(Type.String()) }), { coerce: false })
    assert.deepEqual(runPrepare(result.ok ? result.code : '', { tags: [] })?.tags, [])
  })

  test('a scalar where an array is expected falls back to the generic path', () => {
    const result = generatePrepare(Type.Object({ tags: Type.Array(Type.String()) }), { coerce: false })
    assert.equal(runPrepare(result.ok ? result.code : '', { tags: 'x' }), undefined)
  })

  test('an array of objects is supported on the fast path', () => {
    const result = generatePrepare(Type.Object({ items: Type.Array(Type.Object({ sku: Type.String() })) }), { coerce: false })
    assert.equal(result.ok, true)
    const output = runPrepare(result.ok ? result.code : '', { items: [{ sku: 'ABC' }, { sku: 'DEF' }] })
    assert.deepEqual(records(output?.items).map((item) => item.sku), ['ABC', 'DEF'])
    assert.equal(runPrepare(result.ok ? result.code : '', { items: [{ sku: 123 }] }), undefined)
  })

  test('a matrix (array of arrays) is supported on the fast path', () => {
    const result = generatePrepare(Type.Object({ matrix: Type.Array(Type.Array(Type.Integer())) }), { coerce: true })
    assert.equal(result.ok, true)
    const output = runPrepare(result.ok ? result.code : '', { matrix: [['1', '2'], ['3', '4']] })
    assert.deepEqual(output?.matrix, [[1, 2], [3, 4]])
  })
})
