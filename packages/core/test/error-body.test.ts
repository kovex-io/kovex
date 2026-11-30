import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { Value } from 'typebox/value'
import { ProblemSchema, formatProblem, resolveErrorBody } from '../src/support/errors/error-body.ts'
import type { Failure } from '../src/support/errors/failure.ts'
import { ContentType } from '../src/support/http/media-type.ts'

const notFound: Failure = { status: 404, code: 'NOT_FOUND', message: 'no such user', instance: '/u/7' }
const withDetails: Failure = { ...notFound, details: [{ in: 'body', path: '/name', message: 'required' }] }
const crashed: Failure = { status: 500, code: 'INTERNAL_SERVER_ERROR', message: 'kaboom', instance: '/u/7', cause: new Error('kaboom') }

describe('formatProblem', () => {
  test('a 404 failure is a problem document with type, title, status, code, instance and detail', () => {
    assert.deepEqual(formatProblem(notFound), {
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      code: 'NOT_FOUND',
      instance: '/u/7',
      detail: 'no such user'
    })
  })

  test('the title is the reason phrase of the status', () => {
    assert.equal(formatProblem({ ...notFound, status: 410 }).title, 'Gone')
  })

  test('details are carried', () => {
    assert.deepEqual(formatProblem(withDetails).details, withDetails.details)
  })

  test('a 5xx with a cause carries its stack; a 4xx with a cause does not', () => {
    assert.equal(formatProblem(crashed).stack, crashed.cause?.stack)
    assert.equal('stack' in formatProblem({ ...notFound, cause: new Error('x') }), false)
  })

  test('headers of the failure are not part of the document', () => {
    assert.equal('headers' in formatProblem({ ...notFound, headers: { 'retry-after': '5' } }), false)
  })

  test('every document formatProblem produces fits ProblemSchema, and an extra member does not', () => {
    for (const failure of [notFound, withDetails, crashed]) assert.equal(Value.Check(ProblemSchema, formatProblem(failure)), true)
    assert.equal(Value.Check(ProblemSchema, { ...formatProblem(notFound), extra: 1 }), false)
  })
})

describe('resolveErrorBody', () => {
  test('the default body is the problem document sent as problem+json', () => {
    const body = resolveErrorBody(undefined)
    assert.equal(body.schema, ProblemSchema)
    assert.equal(body.format, formatProblem)
    assert.equal(body.contentType, ContentType.ProblemJson)
  })

  test('an app-defined body is sent as application/json', () => {
    const schema = Type.Object({ code: Type.String() })
    const format = (failure: Failure) => ({ code: failure.code })
    const body = resolveErrorBody({ schema, format })
    assert.equal(body.schema, schema)
    assert.equal(body.format, format)
    assert.equal(body.contentType, ContentType.Json)
  })
})
