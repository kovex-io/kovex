import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findInlineThrowMessages } from '../../../../test-support/guards/throw-message.ts'
import { parseSource } from '../../../../test-support/guards/parse.ts'

const lines = (text: string) => findInlineThrowMessages(parseSource('sample.ts', text)).map((hit) => hit.line)

test('a string literal message is found', () => {
  assert.deepEqual(lines("throw new Error('boom')"), [1])
})

test('a template message is found', () => {
  assert.deepEqual(lines('throw new TypeError(`bad ${x}`)'), [1])
})

test('a template without substitutions is found', () => {
  assert.deepEqual(lines('throw new Error(`boom`)'), [1])
})

test('the line of the throw is reported', () => {
  assert.deepEqual(lines("const a = 1\nthrow new Error('boom')"), [2])
})

test('a catalogue entry is not', () => {
  assert.deepEqual(lines('throw new Error(AppMessage.closed(name))'), [])
})

test('a rethrown value is not', () => {
  assert.deepEqual(lines('throw error'), [])
})

test('a named constant is not', () => {
  assert.deepEqual(lines('throw new Error(NOT_FOUND)'), [])
})

test('an error built without arguments is not', () => {
  assert.deepEqual(lines('throw new Error()'), [])
})
