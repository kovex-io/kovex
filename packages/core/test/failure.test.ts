import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { failureFrom } from '../src/support/errors/failure.ts'
import { ErrorCode, codeForStatus } from '../src/support/errors/error-code.ts'
import { HttpError } from '../src/support/errors/errors.ts'
import { HttpStatus } from '../src/support/http/status.ts'

class UserNotFound extends Error {}
class Other extends Error {}

const INSTANCE = '/users/7'
const prod = { dev: false, instance: INSTANCE }
const dev = { dev: true, instance: INSTANCE }
const NOT_FOUND = 404
const SERVER_ERROR = 500
const UNAVAILABLE = 503
const TOO_MANY = 429

describe('failureFrom', () => {
  test('a mapped exception takes the entry status and code and its own message below 500', () => {
    const failure = failureFrom(new UserNotFound('user 7 not found'), { status: NOT_FOUND, when: UserNotFound, code: 'USER_NOT_FOUND' }, prod)
    assert.deepEqual(failure, { status: NOT_FOUND, code: 'USER_NOT_FOUND', message: 'user 7 not found', instance: INSTANCE })
  })

  test('a mapped exception without an entry code takes the code of the status', () => {
    assert.equal(failureFrom(new UserNotFound('x'), { status: NOT_FOUND, when: UserNotFound }, prod).code, 'NOT_FOUND')
  })

  test('the entry message overrides the exception message', () => {
    const failure = failureFrom(new UserNotFound('user 7 not found'), { status: NOT_FOUND, when: UserNotFound, message: 'No such user' }, prod)
    assert.equal(failure.message, 'No such user')
  })

  test('an unmapped exception is a 500 whose message is the reason phrase in production', () => {
    const failure = failureFrom(new Error('db password leaked'), undefined, prod)
    assert.deepEqual(failure, { status: SERVER_ERROR, code: 'INTERNAL_SERVER_ERROR', message: 'Internal Server Error', instance: INSTANCE })
  })

  test('an exception mapped to a 5xx never sends its own message in production, and sends the entry message when there is one', () => {
    const leaky = new Other('redis at 10.0.0.5 down')
    assert.equal(failureFrom(leaky, { status: UNAVAILABLE, when: Other }, prod).message, 'Service Unavailable')
    assert.equal(failureFrom(leaky, { status: UNAVAILABLE, when: Other, message: 'Try again later' }, prod).message, 'Try again later')
  })

  test('an HttpError keeps its status, code, detail, details and headers', () => {
    const limited = new HttpError(TOO_MANY, 'slow', { detail: 'Too many requests', code: 'RATE_LIMITED', details: { retry: 5 }, headers: { 'retry-after': '5' } })
    assert.deepEqual(failureFrom(limited, undefined, prod), {
      status: TOO_MANY,
      code: 'RATE_LIMITED',
      message: 'Too many requests',
      details: { retry: 5 },
      instance: INSTANCE,
      headers: { 'retry-after': '5' }
    })
  })

  test('a 5xx HttpError does not send its detail in production', () => {
    assert.equal(failureFrom(new HttpError(UNAVAILABLE, 'pool exhausted'), undefined, prod).message, 'Service Unavailable')
  })

  test('an HttpError with a status that is not an error status is a 500', () => {
    const failure = failureFrom(new HttpError(HttpStatus.OK, 'x'), undefined, prod)
    assert.equal(failure.status, SERVER_ERROR)
    assert.equal(failure.message, 'Internal Server Error')
  })

  test('a value that is not an Error is a 500 and a plain object status is not trusted', () => {
    for (const thrown of ['x', null, { status: 418 }]) {
      const failure = failureFrom(thrown, undefined, prod)
      assert.equal(failure.status, SERVER_ERROR)
      assert.equal(failure.message, 'Internal Server Error')
      assert.equal(failure.cause, undefined)
    }
  })

  test('development carries the exception message and the cause, for a 5xx too', () => {
    const kaboom = new Error('kaboom')
    const failure = failureFrom(kaboom, undefined, dev)
    assert.equal(failure.message, 'kaboom')
    assert.equal(failure.cause, kaboom)
    const fromText = failureFrom('x', undefined, dev)
    assert.equal(fromText.cause?.message, 'x')
    assert.equal(fromText.message, 'x')
  })
})

describe('codeForStatus', () => {
  test('is the reason phrase in upper snake case', () => {
    assert.equal(codeForStatus(NOT_FOUND), 'NOT_FOUND')
    assert.equal(codeForStatus(409), 'CONFLICT')
    assert.equal(codeForStatus(418), 'IM_A_TEAPOT')
    assert.equal(codeForStatus(599), 'ERROR')
  })

  test('every ErrorCode for a plain status equals codeForStatus of it', () => {
    assert.equal(ErrorCode.NotFound, codeForStatus(HttpStatus.NotFound))
    assert.equal(ErrorCode.MethodNotAllowed, codeForStatus(HttpStatus.MethodNotAllowed))
    assert.equal(ErrorCode.NotAcceptable, codeForStatus(HttpStatus.NotAcceptable))
    assert.equal(ErrorCode.UnsupportedMediaType, codeForStatus(HttpStatus.UnsupportedMediaType))
    assert.equal(ErrorCode.InternalError, codeForStatus(HttpStatus.InternalServerError))
  })
})
