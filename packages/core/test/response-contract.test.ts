import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type as t } from 'typebox'
import { isEmptyBody, PlainReturn, responseContractOf } from '../src/routing/response-contract.ts'
import { Empty } from '../src/routing/spec.ts'

const OK = 200
const CREATED = 201
const ACCEPTED = 202
const NO_CONTENT = 204
const NOT_FOUND = 404

const User = t.Object({ id: t.String() })
const Err = t.Object({ code: t.String() })

describe('responseContractOf', () => {
  test('no response map is no contract', () => {
    assert.equal(responseContractOf(undefined), undefined)
    assert.equal(responseContractOf({}), undefined)
    assert.equal(responseContractOf({ response: 'nope' }), undefined)
  })

  test('one 2xx schema is the plain return', () => {
    const contract = responseContractOf({ response: { [CREATED]: User, [NOT_FOUND]: Err } })
    assert.deepEqual(contract?.plain, { kind: PlainReturn.Single, status: CREATED, body: User })
    assert.deepEqual([...(contract?.bodies.keys() ?? [])], [CREATED, NOT_FOUND])
  })

  test('one 2xx Empty is the plain return', () => {
    const contract = responseContractOf({ response: { [NO_CONTENT]: Empty } })
    assert.deepEqual(contract?.plain, { kind: PlainReturn.Single, status: NO_CONTENT, body: Empty })
  })

  test('several 2xx entries make a plain return ambiguous', () => {
    const contract = responseContractOf({ response: { [CREATED]: User, [ACCEPTED]: Empty } })
    assert.deepEqual(contract?.plain, { kind: PlainReturn.Ambiguous, statuses: [CREATED, ACCEPTED] })
  })

  test('a map with no 2xx leaves a plain return unchecked', () => {
    const contract = responseContractOf({ response: { [NOT_FOUND]: Err } })
    assert.deepEqual(contract?.plain, { kind: PlainReturn.Unchecked })
  })

  test('an entry that is not a schema is ignored', () => {
    const contract = responseContractOf({ response: { [OK]: User, [CREATED]: 'not a schema' } })
    assert.deepEqual([...(contract?.bodies.keys() ?? [])], [OK])
  })

  test('the same metadata gives the same contract object', () => {
    const meta = { response: { [OK]: User } }
    assert.equal(responseContractOf(meta), responseContractOf(meta))
  })
})

describe('Empty', () => {
  test('only the marker itself is an empty body', () => {
    assert.equal(isEmptyBody(Empty), true)
    assert.equal(isEmptyBody({ kovexEmpty: true }), false)
    assert.equal(isEmptyBody(User), false)
  })
})
