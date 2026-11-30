import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { firstReading, parseProbeLine, parseIdleLine } from '../../../scripts/lib/request-cost.ts'

describe('probe lines', () => {
  test('a time line gives the CPU per request', () => {
    assert.deepEqual(parseProbeLine('COST {"requests":1000,"cpuMicros":15400}'), { kind: 'time', requests: 1000, cpuMicrosPerRequest: 15.4 })
  })

  test('a count line gives promises, Errors and header bytes per request', () => {
    const line = 'COST {"requests":200,"promises":600,"errors":20,"headerBytes":24000}'
    assert.deepEqual(parseProbeLine(line), { kind: 'count', requests: 200, promisesPerRequest: 3, errorsPerRequest: 0.1, headerBytesPerReply: 120 })
  })

  test('a line without the COST prefix is not a reading', () => {
    assert.equal(parseProbeLine('{"requests":1,"cpuMicros":1}'), undefined)
  })

  test('malformed JSON after the prefix is not a reading', () => {
    assert.equal(parseProbeLine('COST {"requests":'), undefined)
  })

  test('a reading over no requests is not a reading', () => {
    assert.equal(parseProbeLine('COST {"requests":0,"cpuMicros":0}'), undefined)
  })
})

describe('first reading', () => {
  test('firstReading skips lines the parser rejects and returns the first reading', () => {
    const text = 'noise\nCOST {"requests":10,"cpuMicros":50}\nCOST {"requests":1,"cpuMicros":9}\n'
    assert.deepEqual(firstReading(text, parseProbeLine), { kind: 'time', requests: 10, cpuMicrosPerRequest: 5 })
  })

  test('firstReading is undefined when no line is a reading', () => {
    assert.equal(firstReading('noise\n', parseProbeLine), undefined)
  })
})

describe('idle lines', () => {
  test('an idle line gives resident and heap bytes', () => {
    assert.deepEqual(parseIdleLine('IDLE {"rss":5000,"heapUsed":300}'), { rssBytes: 5000, heapUsedBytes: 300 })
  })

  test('a line without the IDLE prefix is not a reading', () => {
    assert.equal(parseIdleLine('COST {"rss":1,"heapUsed":1}'), undefined)
  })
})
