// Generates or ratchets the shrink-only allowlists of the guards.
// Usage: node --import tsx scripts/guard-allowlist.ts <guard> --write | --ratchet
// Guards: function-length, no-unsafe-types.
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PLACEHOLDER_REASON, ratchet, type AllowEntry, type Finding } from '../test-support/guards/allowlist.ts'
import { functionLengthFindings, readAllowlist, unsafeTypeFindings, writeAllowlist, type Allowlist } from '../test-support/guards/run.ts'
import { MAX_FUNCTION_LINES } from '../test-support/guards/function-length.ts'

const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
const MODE_WRITE = '--write'
const MODE_RATCHET = '--ratchet'
const USAGE_EXIT_CODE = 2

export interface Target {
  readonly allowlist: string
  findings(): Finding[]
  readonly limit: number
}

const TARGETS: Readonly<Record<string, readonly Target[]>> = {
  'function-length': [
    { allowlist: 'packages/core/test/guards/function-length.allowlist.json', findings: () => functionLengthFindings(resolve(REPO_ROOT, 'packages/core/src')), limit: MAX_FUNCTION_LINES },
    { allowlist: 'packages/build/test/guards/function-length.allowlist.json', findings: () => functionLengthFindings(resolve(REPO_ROOT, 'packages/build/src')), limit: MAX_FUNCTION_LINES }
  ],
  'no-unsafe-types': [
    { allowlist: 'packages/core/test/guards/no-unsafe-types.allowlist.json', findings: () => unsafeTypeFindings(REPO_ROOT, ['packages/core/src', 'packages/core/test']), limit: 0 },
    { allowlist: 'packages/build/test/guards/no-unsafe-types.allowlist.json', findings: () => unsafeTypeFindings(REPO_ROOT, ['packages/build/src', 'packages/build/test', 'scripts', 'test-support', 'examples']), limit: 0 }
  ]
}

// Deterministic: sorted by file, then name, so a second run changes nothing.
const bySortKey = (a: AllowEntry, b: AllowEntry): number => {
  if (a.file !== b.file) return a.file < b.file ? -1 : 1
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

export class AllowlistExists extends Error {
  constructor(path: string) {
    super(`${path} already exists; use ${MODE_RATCHET}, or edit the file by hand and give the new entry a reason`)
    this.name = 'AllowlistExists'
  }
}

export class AllowlistMissing extends Error {
  constructor(path: string) {
    super(`${path} does not exist; run ${MODE_WRITE} first`)
    this.name = 'AllowlistMissing'
  }
}

// Only for a guard that has no allowlist yet: a second run could add entries, and an allowlist only shrinks.
export function generateAllowlist(target: Target, path: string): Allowlist {
  if (existsSync(path)) throw new AllowlistExists(path)
  const entries = target.findings()
    .filter((finding) => finding.value > target.limit)
    .map((finding): AllowEntry => ({ ...finding, reason: PLACEHOLDER_REASON }))
    .sort(bySortKey)
  const allowlist = { maxEntries: entries.length, entries }
  writeAllowlist(path, allowlist)
  return allowlist
}

// Lowers values and drops fixed entries. It adds no entry and leaves every reason as written.
export function ratchetAllowlist(target: Target, path: string): Allowlist {
  if (!existsSync(path)) throw new AllowlistMissing(path)
  const current = readAllowlist(path)
  const entries = ratchet(target.findings(), current.entries, target.limit)
  const allowlist = { maxEntries: Math.min(current.maxEntries, entries.length), entries }
  writeAllowlist(path, allowlist)
  return allowlist
}

function main(): void {
  const [guard, mode] = process.argv.slice(2)
  const targets = guard === undefined ? undefined : TARGETS[guard]
  if (targets === undefined || (mode !== MODE_WRITE && mode !== MODE_RATCHET)) {
    console.error(`usage: guard-allowlist.ts <${Object.keys(TARGETS).join('|')}> ${MODE_WRITE}|${MODE_RATCHET}`)
    process.exitCode = USAGE_EXIT_CODE
    return
  }
  for (const target of targets) {
    const path = resolve(REPO_ROOT, target.allowlist)
    const next = mode === MODE_WRITE ? generateAllowlist(target, path) : ratchetAllowlist(target, path)
    console.log(`${target.allowlist}: ${next.entries.length} entries`)
  }
}

const isEntryPoint = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntryPoint) main()
