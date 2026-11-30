import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { median, spread, parseThroughput, successfulRate, nonSuccessCount } from '../../../scripts/lib/bench-stats.ts'

describe('bench statistics', () => {
  test('median of an odd and an even sample', () => {
    assert.equal(median([5, 1, 3]), 3)
    assert.equal(median([4, 1, 3, 2]), 2.5)
  })

  test('spread is zero for equal samples', () => {
    assert.equal(spread([7, 7, 7]), 0)
  })

  test('parseThroughput reads both endpoints from bench-throughput output', () => {
    const text = 'GET /users/:id: 42378 req/s\nPOST /users: 37380 req/s\n'
    assert.deepEqual(parseThroughput(text), { 'GET /users/:id': 42378, 'POST /users': 37380 })
  })

  test('parseThroughput rejects output without a throughput line', () => {
    assert.throws(() => parseThroughput('server crashed\n'), /no throughput line/)
  })
})

describe('successful replies', () => {
  test('successfulRate keeps only the 2xx share of the mean rate', () => {
    assert.equal(successfulRate({ requests: { mean: 80000, total: 800000 }, '2xx': 32000 }), 3200)
  })

  test('successfulRate is zero when no request completed', () => {
    assert.equal(successfulRate({ requests: { mean: 0, total: 0 }, '2xx': 0 }), 0)
  })

  test('nonSuccessCount counts every reply that is not 2xx', () => {
    assert.equal(nonSuccessCount({ requests: { mean: 80000, total: 800000 }, '2xx': 32000 }), 768000)
  })
})
