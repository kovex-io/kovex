import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { growthBetween, withinLeakTolerance, LEAK_TOLERANCE_BYTES, type MemorySample } from '../../../scripts/lib/memory-stats.ts'

const MB = 1024 * 1024
const REQUESTS = 200_000

function sample(overrides: Partial<MemorySample> = {}): MemorySample {
  return { heapUsed: 6 * MB, rss: 50 * MB, external: 2 * MB, arrayBuffers: 0, scavenges: 0, majorGcs: 0, ...overrides }
}

describe('memory statistics', () => {
  test('growthBetween reports heap and rss deltas', () => {
    const growth = growthBetween(sample(), sample({ heapUsed: 7 * MB, rss: 80 * MB }))
    assert.equal(growth.heapBytes, MB)
    assert.equal(growth.rssBytes, 30 * MB)
  })

  test('scavengesPer1000 divides by requests', () => {
    const growth = growthBetween(sample({ scavenges: 10 }), sample({ scavenges: 110 }))
    assert.equal(growth.scavengesPer1000(REQUESTS), 0.5)
  })

  test('withinLeakTolerance is true for a flat series and false for a rising one', () => {
    const flat = [sample(), sample({ heapUsed: 6.2 * MB }), sample({ heapUsed: 6.1 * MB }), sample({ heapUsed: 6.3 * MB })]
    const rising = [sample(), sample({ heapUsed: 7 * MB }), sample({ heapUsed: 9 * MB }), sample({ heapUsed: 11 * MB })]
    assert.equal(withinLeakTolerance(flat, LEAK_TOLERANCE_BYTES), true)
    assert.equal(withinLeakTolerance(rising, LEAK_TOLERANCE_BYTES), false)
  })

  test('the first sample is ignored so warm-up growth is not a leak', () => {
    const warmUp = [sample({ heapUsed: 4 * MB }), sample({ heapUsed: 12 * MB }), sample({ heapUsed: 12.2 * MB }), sample({ heapUsed: 12.4 * MB })]
    assert.equal(withinLeakTolerance(warmUp, LEAK_TOLERANCE_BYTES), true)
  })

  test('withinLeakTolerance needs at least three samples and names the count it got', () => {
    assert.throws(() => withinLeakTolerance([sample(), sample()], LEAK_TOLERANCE_BYTES), /at least 3 samples, got 2/)
  })

  test('the default tolerance is one MiB', () => {
    assert.equal(LEAK_TOLERANCE_BYTES, MB)
  })
})
