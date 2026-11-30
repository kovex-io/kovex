import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveRequestId, MAX_REQUEST_ID_LENGTH } from '../src/context/request-id.ts'

const fixed = () => 'generated-id'

test('keeps a safe incoming id', () => {
  assert.equal(resolveRequestId('abc-123_X.y', fixed), 'abc-123_X.y')
})

test('generates when missing, empty, too long, or containing unsafe characters', () => {
  assert.equal(resolveRequestId(undefined, fixed), 'generated-id')
  assert.equal(resolveRequestId('', fixed), 'generated-id')
  assert.equal(resolveRequestId('a'.repeat(MAX_REQUEST_ID_LENGTH + 1), fixed), 'generated-id')
  assert.equal(resolveRequestId('a'.repeat(MAX_REQUEST_ID_LENGTH), fixed), 'a'.repeat(MAX_REQUEST_ID_LENGTH))
  assert.equal(resolveRequestId('has space', fixed), 'generated-id')
  assert.equal(resolveRequestId('café', fixed), 'generated-id')
  assert.equal(resolveRequestId('line\nbreak', fixed), 'generated-id')
})

test('defaults to a random uuid', () => {
  assert.match(resolveRequestId(undefined), /^[0-9a-f-]{36}$/)
})
