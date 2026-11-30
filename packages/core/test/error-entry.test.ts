import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { assertErrorEntries, errorEntriesOf, matchErrorEntry, type ErrorEntry } from '../src/support/errors/error-entry.ts'
import { HttpError } from '../src/support/errors/errors.ts'

class NotFound extends Error {}
class UserNotFound extends NotFound {}
class Other extends Error {}
class Teapot extends HttpError {}

const OK = 200
const NOT_FOUND = 404
const GONE = 410
const UNPROCESSABLE = 422
const WHERE = 'GET /x'
const NONE: readonly ErrorEntry[] = []

describe('matchErrorEntry', () => {
  test('an entry matches an instance of its class and of a subclass', () => {
    const entries = [{ status: NOT_FOUND, when: NotFound }]
    assert.equal(matchErrorEntry(new NotFound(), entries, NONE)?.status, NOT_FOUND)
    assert.equal(matchErrorEntry(new UserNotFound(), entries, NONE)?.status, NOT_FOUND)
    assert.equal(matchErrorEntry(new Other(), entries, NONE), undefined)
  })

  test('the first matching entry wins, so a base class listed first hides a subclass entry', () => {
    const entries = [{ status: NOT_FOUND, when: NotFound }, { status: GONE, when: UserNotFound }]
    assert.equal(matchErrorEntry(new UserNotFound(), entries, NONE)?.status, NOT_FOUND)
  })

  test('a route entry wins over an app entry that also matches', () => {
    const matched = matchErrorEntry(new NotFound(), [{ status: NOT_FOUND, when: NotFound }], [{ status: GONE, when: NotFound }])
    assert.equal(matched?.status, NOT_FOUND)
  })

  test('an app entry is used when no route entry matches', () => {
    const matched = matchErrorEntry(new NotFound(), [{ status: UNPROCESSABLE, when: Other }], [{ status: GONE, when: NotFound }])
    assert.equal(matched?.status, GONE)
  })

  test('when may be a list', () => {
    const entries = [{ status: UNPROCESSABLE, when: [Other, NotFound] }]
    assert.equal(matchErrorEntry(new NotFound(), entries, NONE)?.status, UNPROCESSABLE)
  })

  test('an entry without when matches nothing', () => {
    assert.equal(matchErrorEntry(new NotFound(), [{ status: NOT_FOUND }], [{ status: GONE }]), undefined)
  })

  test('a value that is not an Error matches nothing', () => {
    const entries = [{ status: NOT_FOUND, when: Error }]
    for (const thrown of ['x', null, { status: 418 }]) assert.equal(matchErrorEntry(thrown, entries, NONE), undefined)
  })
})

describe('errorEntriesOf', () => {
  test('reads the errors list and treats anything else as empty', () => {
    const entry = { status: NOT_FOUND, when: NotFound }
    assert.deepEqual(errorEntriesOf({ errors: [entry] }), [entry])
    assert.deepEqual(errorEntriesOf(undefined), [])
    assert.deepEqual(errorEntriesOf({}), [])
    assert.deepEqual(errorEntriesOf({ errors: 'x' }), [])
  })
})

describe('assertErrorEntries', () => {
  test('a well-formed list passes', () => {
    assertErrorEntries([{ status: NOT_FOUND, when: NotFound, code: 'X' }, { status: GONE }], WHERE)
  })

  for (const status of [OK, 399, 600, 404.5]) {
    test(`status ${status} is refused, naming the place`, () => {
      assert.throws(() => assertErrorEntries([{ status }], WHERE), {
        name: 'TypeError',
        message: `GET /x: error entry status ${status} is not between 400 and 599`
      })
    })
  }

  test('when may not name HttpError or a subclass', () => {
    const message = 'GET /x: error entry for status 404 names HttpError or a subclass in "when"; framework and plugin errors keep their status'
    assert.throws(() => assertErrorEntries([{ status: NOT_FOUND, when: HttpError }], WHERE), { name: 'TypeError', message })
    assert.throws(() => assertErrorEntries([{ status: NOT_FOUND, when: [Other, Teapot] }], WHERE), { name: 'TypeError', message })
  })

  test('a value that is not a list is refused', () => {
    assert.throws(() => assertErrorEntries('x', WHERE), { name: 'TypeError', message: 'GET /x: "errors" must be a list of error entries' })
    assert.throws(() => assertErrorEntries([null], WHERE), { name: 'TypeError', message: 'GET /x: "errors" must be a list of error entries' })
  })
})
