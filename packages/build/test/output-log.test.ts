import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { OutputLog } from './helpers/output-log.ts'

describe('OutputLog', () => {
  test('since a mark returns only text appended after it', () => {
    const log = new OutputLog()
    log.append('first\n')
    const mark = log.mark()
    log.append('second\n')
    assert.equal(log.since(mark), 'second\n')
  })

  test('a pattern that appeared before the mark is not found after it', () => {
    const log = new OutputLog()
    log.append('boom from timer\n')
    const mark = log.mark()
    assert.equal(log.since(mark).includes('boom from timer'), false)
  })

  test('marks are monotonic across appends', () => {
    const log = new OutputLog()
    const first = log.mark()
    log.append('abc')
    const second = log.mark()
    assert.ok(second > first)
    assert.equal(log.text, 'abc')
  })
})
