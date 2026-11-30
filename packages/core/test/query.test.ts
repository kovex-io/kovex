import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseQuery } from '../src/context/query.ts'

test('repeats become arrays, + is a space, values are decoded, bare keys are empty strings', () => {
  assert.deepEqual({ ...parseQuery('a=1&a=2&b=%20x&c=a+b&flag') }, { a: ['1', '2'], b: ' x', c: 'a b', flag: '' })
})

test('three or more repeats keep appending', () => {
  assert.deepEqual(parseQuery('k=1&k=2&k=3')['k'], ['1', '2', '3'])
})

test('result is prototype-safe and malformed escapes stay literal', () => {
  const q = parseQuery('__proto__=1&constructor=2&bad=%zz')
  assert.equal(Object.getPrototypeOf(q), null)
  assert.equal(q['__proto__'], '1')
  assert.equal(q['bad'], '%zz')
})

test('empty input and stray ampersands yield no keys', () => {
  assert.deepEqual({ ...parseQuery('') }, {})
  assert.deepEqual({ ...parseQuery('&&') }, {})
})

test('a plus becomes a space even when another escape in the value is malformed', () => {
  assert.equal(parseQuery('a=%zz+b')['a'], '%zz b')
})
