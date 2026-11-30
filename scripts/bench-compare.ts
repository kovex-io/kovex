// Usage: node scripts/bench-compare.ts <baseline.json> <candidate.json>
// Prints a verdict per key and overall. Exit code: 0 within, 1 regressed, 2 inconclusive, not comparable or bad usage.
import { readFileSync } from 'node:fs'
import { compareReports, overallVerdict, parseReport, REGRESSION_TOLERANCE, Verdict, type BenchReport, type Comparison } from './lib/bench-compare.ts'

const ExitCode = { Within: 0, Regressed: 1, Other: 2 } as const
const EXPECTED_ARGUMENTS = 2
const USAGE = 'usage: bench-compare <baseline.json> <candidate.json>'
const PERCENT = 100
const PERCENT_DIGITS = 1

function readReport(path: string): BenchReport {
  try {
    return parseReport(JSON.parse(readFileSync(path, 'utf8')))
  } catch (cause) {
    throw new Error(`cannot read benchmark report ${path}`, { cause })
  }
}

function percent(change: number): string {
  return `${change >= 0 ? '+' : ''}${(change * PERCENT).toFixed(PERCENT_DIGITS)}%`
}

function line(comparison: Comparison): string {
  const change = comparison.change === undefined ? '' : ` ${percent(comparison.change)}`
  return `${comparison.key}${change} ${comparison.verdict}`
}

function exitCodeFor(verdict: Verdict): number {
  if (verdict === Verdict.Within) return ExitCode.Within
  if (verdict === Verdict.Regressed) return ExitCode.Regressed
  return ExitCode.Other
}

function main(args: readonly string[]): void {
  const [baselinePath, candidatePath] = args
  if (args.length !== EXPECTED_ARGUMENTS || baselinePath === undefined || candidatePath === undefined) {
    console.error(USAGE)
    process.exitCode = ExitCode.Other
    return
  }
  const comparisons = compareReports(readReport(baselinePath), readReport(candidatePath), REGRESSION_TOLERANCE)
  for (const comparison of comparisons) console.log(line(comparison))
  const verdict = overallVerdict(comparisons)
  console.log(`overall ${verdict}`)
  process.exitCode = exitCodeFor(verdict)
}

try {
  main(process.argv.slice(2))
} catch (error: unknown) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = ExitCode.Other
}
