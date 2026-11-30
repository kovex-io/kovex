import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { coverageShare, formatCoverage, type CoverageRow } from '../../../scripts/lib/coverage.ts'

const ROWS: readonly CoverageRow[] = [
  { name: 'user', part: 'body', fast: true },
  { name: 'order', part: 'body', fast: false, reason: 'unsupported keyword "array"' },
  { name: 'page', part: 'query', fast: true },
  { name: 'tags', part: 'body', fast: false, reason: 'unsupported keyword "union"' }
]

describe('coverage report', () => {
  test('the share is the fraction of entries on the fast path', () => {
    assert.equal(coverageShare(ROWS), 0.5)
  })

  test('an empty list has a share of zero, not NaN', () => {
    assert.equal(coverageShare([]), 0)
  })

  test('the formatted report names each entry, its path and the reason for a fallback', () => {
    const lines = formatCoverage(ROWS)
    assert.ok(lines.some((line) => line.includes('user') && line.includes('fast')))
    assert.ok(lines.some((line) => line.includes('order') && line.includes('unsupported keyword "array"')))
    assert.ok(lines.at(-1)?.includes('50.0 %'))
  })
})
