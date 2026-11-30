// Pure formatting for the fast-path coverage report; no I/O, so it is unit tested.
const PERCENT = 100
const NAME_WIDTH = 42
const PART_WIDTH = 7

export interface CoverageRow {
  readonly name: string
  readonly part: string
  readonly fast: boolean
  readonly reason?: string
}

export function coverageShare(rows: readonly CoverageRow[]): number {
  if (rows.length === 0) return 0
  return rows.filter((row) => row.fast).length / rows.length
}

export function formatCoverage(rows: readonly CoverageRow[]): string[] {
  const lines = rows.map((row) => {
    const outcome = row.fast ? 'fast' : `generic (${row.reason ?? 'no reason recorded'})`
    return `${row.name.padEnd(NAME_WIDTH)} ${row.part.padEnd(PART_WIDTH)} ${outcome}`
  })
  const fast = rows.filter((row) => row.fast).length
  lines.push(`fast path: ${fast} of ${rows.length} entries, ${(coverageShare(rows) * PERCENT).toFixed(1)} %`)
  return lines
}
