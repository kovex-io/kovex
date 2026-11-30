import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpStatus, STATUS_TEXT } from '../src/support/http/status.ts'

test('HttpStatus has readable names for the numeric codes', () => {
  assert.equal(HttpStatus.OK, 200)
  assert.equal(HttpStatus.Created, 201)
  assert.equal(HttpStatus.NoContent, 204)
  assert.equal(HttpStatus.BadRequest, 400)
  assert.equal(HttpStatus.NotFound, 404)
  assert.equal(HttpStatus.MethodNotAllowed, 405)
  assert.equal(HttpStatus.ContentTooLarge, 413)
  assert.equal(HttpStatus.InternalServerError, 500)
})

test('every HttpStatus value has a reason phrase', () => {
  for (const [name, code] of Object.entries(HttpStatus)) {
    assert.equal(typeof STATUS_TEXT[code], 'string', `${name} (${code}) has no text`)
  }
  assert.equal(STATUS_TEXT[HttpStatus.NotFound], 'Not Found')
  assert.equal(STATUS_TEXT[HttpStatus.ContentTooLarge], 'Content Too Large')
})

test('names and codes are unique', () => {
  const codes = Object.values(HttpStatus)
  assert.equal(new Set(codes).size, codes.length)
})

// compile-time: HttpStatus is a closed union of the known codes
export const ok: HttpStatus = HttpStatus.OK
export const literal: HttpStatus = 404
// @ts-expect-error 999 is not a known status
export const unknown: HttpStatus = 999

test('common client-error and redirect codes are named and have reason phrases', () => {
  const expected: [keyof typeof HttpStatus, number, string][] = [
    ['MultipleChoices', 300, 'Multiple Choices'], ['SeeOther', 303, 'See Other'], ['ResetContent', 205, 'Reset Content'],
    ['NotAcceptable', 406, 'Not Acceptable'], ['Gone', 410, 'Gone'], ['LengthRequired', 411, 'Length Required'],
    ['PreconditionFailed', 412, 'Precondition Failed'], ['RangeNotSatisfiable', 416, 'Range Not Satisfiable'],
    ['ExpectationFailed', 417, 'Expectation Failed'], ['ImATeapot', 418, "I'm a teapot"],
    ['MisdirectedRequest', 421, 'Misdirected Request'], ['PreconditionRequired', 428, 'Precondition Required'],
    ['UnavailableForLegalReasons', 451, 'Unavailable For Legal Reasons']
  ]
  for (const [name, code, text] of expected) {
    assert.equal(HttpStatus[name], code, name)
    assert.equal(STATUS_TEXT[code], text, name)
  }
})
