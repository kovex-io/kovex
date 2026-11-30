// Decides whether a benchmark report is within tolerance of a baseline. Pure, so it is unit tested.
export const REGRESSION_TOLERANCE = 0.05
export const WILDCARD_KEY = '*'
import { isRecord } from '../../test-support/values.ts'

const NODE_MAJOR = /^v?(\d+)/

export const Verdict = { Within: 'within', Regressed: 'regressed', Inconclusive: 'inconclusive', NotComparable: 'not-comparable' } as const
export type Verdict = (typeof Verdict)[keyof typeof Verdict]
// Worst first.
const VERDICT_SEVERITY: readonly Verdict[] = [Verdict.Regressed, Verdict.NotComparable, Verdict.Inconclusive, Verdict.Within]

export interface BenchSummaryEntry { readonly median: number; readonly spread: number; readonly rates: readonly number[] }
export interface BenchReport {
  readonly date: string; readonly node: string; readonly platform: string
  readonly commit?: string; readonly dirty?: boolean; readonly cpus?: number; readonly load?: readonly number[]
  readonly options: { readonly seconds: number; readonly connections: number; readonly rounds: number; readonly servers: readonly string[] }
  readonly summary: Readonly<Record<string, BenchSummaryEntry>>
}
export interface Comparison { readonly key: string; readonly baseline?: number; readonly candidate?: number; readonly change?: number; readonly verdict: Verdict }

export const BenchMessage = {
  notAReport: () => 'a benchmark report must be a JSON object',
  badField: (name: string) => `benchmark report field ${name} is missing or has the wrong type`
}

type Fields = Readonly<Record<string, unknown>>

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'number')
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isSummaryEntry(value: unknown): value is BenchSummaryEntry {
  return isRecord(value) && typeof value['median'] === 'number' && typeof value['spread'] === 'number' && isNumberArray(value['rates'])
}

function isOptions(value: unknown): value is BenchReport['options'] {
  return isRecord(value) && typeof value['seconds'] === 'number' && typeof value['connections'] === 'number'
    && typeof value['rounds'] === 'number' && isStringArray(value['servers'])
}

function isSummary(value: unknown): value is BenchReport['summary'] {
  return isRecord(value) && Object.values(value).every(isSummaryEntry)
}

function isOptionalOf(value: unknown, guard: (item: unknown) => boolean): boolean {
  return value === undefined || guard(value)
}

function firstBadField(fields: Fields): string | undefined {
  const checks: readonly (readonly [string, boolean])[] = [
    ['summary', isSummary(fields['summary'])],
    ['date', typeof fields['date'] === 'string'],
    ['node', typeof fields['node'] === 'string'],
    ['platform', typeof fields['platform'] === 'string'],
    ['options', isOptions(fields['options'])],
    ['commit', isOptionalOf(fields['commit'], (v) => typeof v === 'string')],
    ['dirty', isOptionalOf(fields['dirty'], (v) => typeof v === 'boolean')],
    ['cpus', isOptionalOf(fields['cpus'], (v) => typeof v === 'number')],
    ['load', isOptionalOf(fields['load'], isNumberArray)]
  ]
  return checks.find(([, valid]) => !valid)?.[0]
}

function isReport(value: Fields): value is Fields & BenchReport {
  return firstBadField(value) === undefined
}

export function parseReport(value: unknown): BenchReport {
  if (!isRecord(value)) throw new Error(BenchMessage.notAReport())
  const bad = firstBadField(value)
  if (bad !== undefined) throw new Error(BenchMessage.badField(bad))
  if (!isReport(value)) throw new Error(BenchMessage.notAReport())
  return value
}

function nodeMajor(version: string): string {
  return NODE_MAJOR.exec(version)?.[1] ?? version
}

function isComparable(baseline: BenchReport, candidate: BenchReport): boolean {
  return baseline.platform === candidate.platform
    && nodeMajor(baseline.node) === nodeMajor(candidate.node)
    && baseline.options.seconds === candidate.options.seconds
    && baseline.options.connections === candidate.options.connections
}

function compareEntries(key: string, baseline: BenchSummaryEntry, candidate: BenchSummaryEntry, tolerance: number): Comparison {
  const change = (candidate.median - baseline.median) / baseline.median
  const shared = { key, baseline: baseline.median, candidate: candidate.median, change }
  if (baseline.spread > tolerance || candidate.spread > tolerance) return { ...shared, verdict: Verdict.Inconclusive }
  if (change < -tolerance) return { ...shared, verdict: Verdict.Regressed }
  return { ...shared, verdict: Verdict.Within }
}

export function compareReports(baseline: BenchReport, candidate: BenchReport, tolerance: number = REGRESSION_TOLERANCE): Comparison[] {
  if (!isComparable(baseline, candidate)) return [{ key: WILDCARD_KEY, verdict: Verdict.NotComparable }]
  const keys = new Set([...Object.keys(baseline.summary), ...Object.keys(candidate.summary)])
  return [...keys].map((key) => {
    const before = baseline.summary[key]
    const after = candidate.summary[key]
    if (before === undefined || after === undefined) return { key, verdict: Verdict.NotComparable }
    return compareEntries(key, before, after, tolerance)
  })
}

export function overallVerdict(comparisons: readonly Comparison[]): Verdict {
  if (comparisons.length === 0) return Verdict.NotComparable
  return VERDICT_SEVERITY.find((verdict) => comparisons.some((c) => c.verdict === verdict)) ?? Verdict.NotComparable
}
