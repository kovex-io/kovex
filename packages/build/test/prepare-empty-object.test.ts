import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { generatePrepare } from '../src/validators/prepare.ts'
import { runPrepare, type Prepared } from './helpers/run-prepare.ts'

// Output objects have no prototype, so they are compared as plain JSON.
function toPlain(value: Prepared): Record<string, unknown> {
  return JSON.parse(JSON.stringify(value))
}

describe('empty object schemas on the fast path reject every key', () => {
  test('a root empty object accepts {} and refuses any key', () => {
    const result = generatePrepare(Type.Object({}), { coerce: false })
    assert.equal(result.ok, true)
    const code = result.ok ? result.code : ''
    assert.deepEqual(toPlain(runPrepare(code, {})), {})
    assert.equal(runPrepare(code, { a: 1 }), undefined)
  })

  test('a nested empty object refuses keys inside it', () => {
    const result = generatePrepare(Type.Object({ meta: Type.Object({}) }), { coerce: true })
    assert.equal(result.ok, true)
    const code = result.ok ? result.code : ''
    assert.deepEqual(toPlain(runPrepare(code, { meta: {} })), { meta: {} })
    assert.equal(runPrepare(code, { meta: { x: 1 } }), undefined)
  })
})
