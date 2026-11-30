import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { generatePrepare } from '../src/validators/prepare.ts'
import { runPrepare, type Prepared } from './helpers/run-prepare.ts'

// Output objects have no prototype, so they are compared as plain JSON.
function toPlain(value: Prepared): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value))
}

describe('open objects keep unknown keys, as the generic path does', () => {
  test('extra keys are kept with their values and declared keys are still validated', () => {
    const result = generatePrepare(Type.Object({ a: Type.String() }, { additionalProperties: true }), { coerce: false })
    assert.equal(result.ok, true)
    const code = result.ok ? result.code : ''
    assert.deepEqual(toPlain(runPrepare(code, { a: 'x', extra: 1, nested: { b: 2 } })), { a: 'x', extra: 1, nested: { b: 2 } })
    assert.equal(runPrepare(code, { a: 1 }), undefined)
  })

  test('an open object with no declared keys keeps every key', () => {
    const result = generatePrepare(Type.Object({}, { additionalProperties: true }), { coerce: false })
    assert.equal(result.ok, true)
    assert.deepEqual(toPlain(runPrepare(result.ok ? result.code : '', { x: 1 })), { x: 1 })
  })

  test('a nested open object keeps its extra keys', () => {
    const meta = Type.Object({ k: Type.String() }, { additionalProperties: true })
    const result = generatePrepare(Type.Object({ meta }), { coerce: false })
    assert.equal(result.ok, true)
    assert.deepEqual(toPlain(runPrepare(result.ok ? result.code : '', { meta: { k: 'a', z: 2 } })), { meta: { k: 'a', z: 2 } })
  })

  test('an open object with a __proto__ key falls back', () => {
    const result = generatePrepare(Type.Object({ a: Type.String() }, { additionalProperties: true }), { coerce: false })
    assert.equal(result.ok, true)
    const code = result.ok ? result.code : ''
    assert.equal(runPrepare(code, JSON.parse('{"__proto__":{"x":1},"a":"x"}')), undefined)
    assert.equal(runPrepare(code, { a: 'x', constructor: 1 }), undefined)
    assert.equal(runPrepare(code, { a: 'x', prototype: 1 }), undefined)
  })

  test('a nested open object with a __proto__ key falls back', () => {
    const meta = Type.Object({ k: Type.String() }, { additionalProperties: true })
    const result = generatePrepare(Type.Object({ meta }), { coerce: false })
    assert.equal(result.ok, true)
    assert.equal(runPrepare(result.ok ? result.code : '', JSON.parse('{"meta":{"k":"a","__proto__":{"x":1}}}')), undefined)
  })

  test('unknown keys keep their position', () => {
    const result = generatePrepare(Type.Object({ a: Type.String() }, { additionalProperties: true }), { coerce: false })
    assert.equal(result.ok, true)
    const output = runPrepare(result.ok ? result.code : '', { z: 1, a: 'x' })
    assert.deepEqual(Object.keys(output ?? {}), ['z', 'a'])
  })

  test('the result has the prototype kind of the input', () => {
    const result = generatePrepare(Type.Object({ a: Type.String() }, { additionalProperties: true }), { coerce: false })
    const code = result.ok ? result.code : ''
    assert.equal(Object.getPrototypeOf(runPrepare(code, { a: 'x' })), Object.prototype)
    assert.equal(Object.getPrototypeOf(runPrepare(code, Object.assign(Object.create(null), { a: 'x' }))), null)
  })

  test('an input that is neither a plain nor a prototype-less object falls back', () => {
    class Given { a = 'x' }
    const result = generatePrepare(Type.Object({ a: Type.String() }, { additionalProperties: true }), { coerce: false })
    assert.equal(runPrepare(result.ok ? result.code : '', new Given()), undefined)
  })
})
