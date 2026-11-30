import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareReports, overallVerdict, parseReport, type BenchReport, type BenchSummaryEntry } from '../../../scripts/lib/bench-compare.ts'
import { COST_REPORT_SUFFIX } from '../../../scripts/lib/cost-run.ts'

const RESULTS_DIR = fileURLToPath(new URL('../../../benchmarks/results/', import.meta.url))
const KEY = 'kovex|GET /users/:id'
const entry = (median: number, spread = 0.01): BenchSummaryEntry => ({ median, spread, rates: [median] })
const report = (summary: Record<string, BenchSummaryEntry>, overrides: Partial<BenchReport> = {}): BenchReport => ({
  date: '2026-11-18T00:00:00.000Z', node: 'v22.18.0', platform: 'darwin',
  options: { seconds: 10, connections: 32, rounds: 5, servers: ['kovex'] }, summary, ...overrides
})
const verdicts = (a: BenchReport, b: BenchReport) => compareReports(a, b).map((c) => [c.key, c.verdict])

test('a drop of 4 % is within', () => {
  assert.deepEqual(verdicts(report({ [KEY]: entry(1000) }), report({ [KEY]: entry(960) })), [[KEY, 'within']])
})

test('a drop of 6 % is a regression', () => {
  assert.deepEqual(verdicts(report({ [KEY]: entry(1000) }), report({ [KEY]: entry(940) })), [[KEY, 'regressed']])
})

test('a gain is within', () => {
  assert.deepEqual(verdicts(report({ [KEY]: entry(1000) }), report({ [KEY]: entry(1200) })), [[KEY, 'within']])
})

test('a spread above the tolerance is inconclusive, even for a large drop', () => {
  assert.deepEqual(verdicts(report({ [KEY]: entry(1000, 0.08) }), report({ [KEY]: entry(800) })), [[KEY, 'inconclusive']])
})

test('reports taken with different options are not comparable', () => {
  const other = report({ [KEY]: entry(1000) }, { options: { seconds: 5, connections: 32, rounds: 5, servers: ['kovex'] } })
  assert.deepEqual(verdicts(report({ [KEY]: entry(1000) }), other), [['*', 'not-comparable']])
})

test('reports from different Node majors are not comparable', () => {
  const other = report({ [KEY]: entry(1000) }, { node: 'v24.0.0' })
  assert.deepEqual(verdicts(report({ [KEY]: entry(1000) }), other), [['*', 'not-comparable']])
})

test('reports from different platforms are not comparable', () => {
  const other = report({ [KEY]: entry(1000) }, { platform: 'linux' })
  assert.deepEqual(verdicts(report({ [KEY]: entry(1000) }), other), [['*', 'not-comparable']])
})

test('a key that only one report has is not comparable', () => {
  const result = verdicts(report({ [KEY]: entry(1000) }), report({ 'raw|GET /users/:id': entry(1000) }))
  assert.deepEqual(result.map(([, verdict]) => verdict), ['not-comparable', 'not-comparable'])
})

test('the overall verdict is the worst one', () => {
  assert.equal(overallVerdict([{ key: 'a', verdict: 'within' }, { key: 'b', verdict: 'regressed' }, { key: 'c', verdict: 'inconclusive' }]), 'regressed')
  assert.equal(overallVerdict([{ key: 'a', verdict: 'within' }, { key: 'c', verdict: 'inconclusive' }]), 'inconclusive')
  assert.equal(overallVerdict([]), 'not-comparable')
})

test('a report without a summary is refused by name', () => {
  assert.throws(() => parseReport({ date: 'x' }), /summary/)
})

test('the recorded throughput reports parse', () => {
  const files = readdirSync(RESULTS_DIR).filter((name) => name.endsWith('.json') && !name.endsWith(COST_REPORT_SUFFIX))
  assert.ok(files.length > 0)
  for (const file of files) assert.doesNotThrow(() => parseReport(JSON.parse(readFileSync(join(RESULTS_DIR, file), 'utf8'))), file)
})
