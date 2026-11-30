import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isThenable } from '../src/support/text/thenable.ts'

test('a native promise is thenable', () => {
  assert.equal(isThenable(Promise.resolve(1)), true)
})

test('an object with a callable then is thenable', () => {
  assert.equal(isThenable({ then() {} }), true)
})

test('a function with a callable then is thenable', () => {
  const callable = Object.assign(() => undefined, { then() {} })
  assert.equal(isThenable(callable), true)
})

test('null, a plain object and an object whose then is not callable are not thenable', () => {
  assert.equal(isThenable(null), false)
  assert.equal(isThenable({}), false)
  assert.equal(isThenable({ then: 1 }), false)
})
