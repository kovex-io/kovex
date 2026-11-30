// A shrink-only allowlist: existing debt is recorded with a value, and the value may only go down.
// Pure functions over findings; the guard tests supply the findings and read the verdict.

export interface Finding {
  readonly file: string
  readonly name: string
  readonly value: number
}

export interface AllowEntry extends Finding {
  readonly reason: string
}

export interface Verdict {
  readonly added: Finding[]
  readonly grown: { finding: Finding; allowed: AllowEntry }[]
  readonly notRatcheted: { finding: Finding; allowed: AllowEntry }[]
  readonly mustRemove: AllowEntry[]
  readonly stale: AllowEntry[]
  readonly invalid: string[]
}

export interface JudgeOptions {
  readonly limit: number
  readonly maxEntries: number
}

// What `guard-allowlist.ts --write` stamps on a new entry. It is refused until a person replaces it.
export const PLACEHOLDER_REASON = 'existing at guard introduction'

const AllowlistMessage = {
  maxEntriesMismatch: (maxEntries: number, count: number): string => `maxEntries is ${maxEntries} but the list has ${count} entries; lower it to ${count}`
}

const keyOf = (item: { file: string; name: string }): string => `${item.file}\u0000${item.name}`

function compareEntries(a: AllowEntry, b: AllowEntry): number {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

function structuralProblems(allowed: readonly AllowEntry[], maxEntries: number): string[] {
  const problems: string[] = []
  const seen = new Set<string>()
  allowed.forEach((item, index) => {
    if (item.reason.trim() === '') problems.push(`${item.file} ${item.name}: an entry needs a reason`)
    if (item.reason.startsWith(PLACEHOLDER_REASON)) problems.push(`${item.file} ${item.name}: replace the generated reason with why this entry is sound`)
    if (seen.has(keyOf(item))) problems.push(`${item.file} ${item.name}: duplicate entry`)
    seen.add(keyOf(item))
    const previous = allowed[index - 1]
    if (previous !== undefined && compareEntries(previous, item) > 0) problems.push(`${item.file} ${item.name}: entries must be sorted by file then name`)
  })
  if (allowed.length !== maxEntries) problems.push(AllowlistMessage.maxEntriesMismatch(maxEntries, allowed.length))
  return problems
}

// `measured` holds every function that was measured, including those at or under the limit.
export function judge(measured: readonly Finding[], allowed: readonly AllowEntry[], options: JudgeOptions): Verdict {
  const allowedByKey = new Map(allowed.map((item) => [keyOf(item), item]))
  const measuredByKey = new Map(measured.map((item) => [keyOf(item), item]))
  const over = measured.filter((item) => item.value > options.limit)
  const added: Finding[] = []
  const grown: Verdict['grown'] = []
  const notRatcheted: Verdict['notRatcheted'] = []
  for (const finding of over) {
    const allowedEntry = allowedByKey.get(keyOf(finding))
    if (allowedEntry === undefined) added.push(finding)
    else if (finding.value > allowedEntry.value) grown.push({ finding, allowed: allowedEntry })
    else if (finding.value < allowedEntry.value) notRatcheted.push({ finding, allowed: allowedEntry })
  }
  const mustRemove: AllowEntry[] = []
  const stale: AllowEntry[] = []
  for (const item of allowed) {
    const current = measuredByKey.get(keyOf(item))
    if (current === undefined) stale.push(item)
    else if (current.value <= options.limit) mustRemove.push(item)
  }
  return { added, grown, notRatcheted, mustRemove, stale, invalid: structuralProblems(allowed, options.maxEntries) }
}

// Lowers entries to their current values and drops fixed ones. It never adds an entry and never raises a value.
export function ratchet(measured: readonly Finding[], allowed: readonly AllowEntry[], limit: number): AllowEntry[] {
  const measuredByKey = new Map(measured.map((item) => [keyOf(item), item]))
  return allowed.flatMap((item) => {
    const current = measuredByKey.get(keyOf(item))
    if (current === undefined || current.value <= limit) return []
    return [{ ...item, value: Math.min(item.value, current.value) }]
  })
}

export function describeVerdict(verdict: Verdict): string[] {
  const lines: string[] = []
  for (const finding of verdict.added) lines.push(`new finding ${finding.file} ${finding.name}: ${finding.value}`)
  for (const { finding, allowed } of verdict.grown) lines.push(`grew ${finding.file} ${finding.name}: ${finding.value} (allowed ${allowed.value})`)
  for (const { finding, allowed } of verdict.notRatcheted) lines.push(`shrank ${finding.file} ${finding.name}: ${finding.value}, lower the allowance from ${allowed.value}`)
  for (const item of verdict.mustRemove) lines.push(`remove the entry for ${item.file} ${item.name}: it is within the limit`)
  for (const item of verdict.stale) lines.push(`stale entry ${item.file} ${item.name}: no such function`)
  for (const problem of verdict.invalid) lines.push(`invalid allowlist: ${problem}`)
  return lines
}
