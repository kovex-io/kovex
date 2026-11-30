import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpError, toError } from '../src/support/errors/errors.ts'

test('HttpError keeps its cause', () => {
  const cause = new SyntaxError('bad token')
  const error = new HttpError(400, 'x', { cause })
  assert.equal(error.cause, cause)
})

test('toError keeps an Error as it is and wraps any other value with its text', () => {
  const error = new TypeError('x')
  assert.equal(toError(error), error)
  assert.equal(toError('plain text').message, 'plain text')
})

test('an HttpError has a cause only when one was given', () => {
  const root = new Error('root')
  assert.equal(Object.hasOwn(new HttpError(400, 'bad'), 'cause'), false)
  assert.equal(Object.hasOwn(new HttpError(400, 'bad', { cause: undefined }), 'cause'), false)
  assert.equal(new HttpError(400, 'bad', { cause: root }).cause, root)
})

test('HttpError carries an optional code and details', () => {
  const taken = new HttpError(409, 'taken', { code: 'EMAIL_TAKEN', details: { field: 'email' } })
  assert.equal(taken.code, 'EMAIL_TAKEN')
  assert.deepEqual(taken.details, { field: 'email' })
  const plain = new HttpError(409, 'taken')
  assert.equal(plain.code, undefined)
  assert.equal(plain.details, undefined)
})
