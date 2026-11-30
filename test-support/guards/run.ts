import { readFileSync, writeFileSync } from 'node:fs'
import { relative } from 'node:path'
import { parseSource } from './parse.ts'
import { sourceFiles } from './files.ts'
import type { AllowEntry, Finding, Verdict } from './allowlist.ts'
import { judge } from './allowlist.ts'
import { measureFunctions, MAX_FUNCTION_LINES } from './function-length.ts'
import { findUnsafeTypes } from './unsafe-types.ts'
import { findProcessExits, findProcessMembers } from './process-exit.ts'
import { join } from 'node:path'

export interface Allowlist {
  readonly maxEntries: number
  readonly entries: readonly AllowEntry[]
}

const FORWARD_SLASH = '/'
const BACKSLASH = '\\'

function toEntry(item: unknown, path: string): AllowEntry {
  if (typeof item !== 'object' || item === null) throw new Error(`${path}: every entry must be an object`)
  const fields = new Map(Object.entries(item))
  const file = fields.get('file')
  const name = fields.get('name')
  const value = fields.get('value')
  const reason = fields.get('reason')
  if (typeof file !== 'string' || typeof name !== 'string' || typeof value !== 'number' || typeof reason !== 'string') {
    throw new Error(`${path}: an entry needs string file, name and reason, and a numeric value`)
  }
  return { file, name, value, reason }
}

export function readAllowlist(path: string): Allowlist {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`${path}: the allowlist must be an object`)
  const fields = new Map(Object.entries(parsed))
  const maxEntries = fields.get('maxEntries')
  const entries = fields.get('entries')
  if (typeof maxEntries !== 'number') throw new Error(`${path}: maxEntries must be a number`)
  if (!Array.isArray(entries)) throw new Error(`${path}: entries must be a list`)
  return { maxEntries, entries: entries.map((item) => toEntry(item, path)) }
}

export function writeAllowlist(path: string, allowlist: Allowlist): void {
  writeFileSync(path, `${JSON.stringify(allowlist, null, 2)}\n`)
}

// Every function over the limit in a source tree, keyed by its path relative to that tree.
export function functionLengthFindings(srcRoot: string): Finding[] {
  return sourceFiles(srcRoot).flatMap((file) => {
    const rel = relative(srcRoot, file).split(BACKSLASH).join(FORWARD_SLASH)
    const sourceFile = parseSource(rel, readFileSync(file, 'utf8'))
    return measureFunctions(sourceFile).map((item) => ({ file: rel, name: item.name, value: item.lines }))
  })
}

export function functionLengthVerdict(srcRoot: string, allowlist: Allowlist): Verdict {
  return judge(functionLengthFindings(srcRoot), allowlist.entries, { limit: MAX_FUNCTION_LINES, maxEntries: allowlist.maxEntries })
}

// Each unsafe construct counts toward its (file, rule) pair; the limit is zero, so any count is a finding.
const UNSAFE_LIMIT = 0
const TEST_SEGMENT = /(^|\/)test\//

export function unsafeTypeFindings(repoRoot: string, roots: readonly string[]): Finding[] {
  const counts = new Map<string, Finding>()
  for (const root of roots) {
    for (const file of sourceFiles(join(repoRoot, root))) {
      const rel = relative(repoRoot, file).split(BACKSLASH).join(FORWARD_SLASH)
      const sourceFile = parseSource(rel, readFileSync(file, 'utf8'))
      for (const item of findUnsafeTypes(sourceFile, { isTestFile: TEST_SEGMENT.test(rel) })) {
        const key = `${rel}\u0000${item.rule}`
        const existing = counts.get(key)
        counts.set(key, { file: rel, name: item.rule, value: (existing?.value ?? 0) + 1 })
      }
    }
  }
  return [...counts.values()]
}

export function unsafeTypesVerdict(repoRoot: string, roots: readonly string[], allowlist: Allowlist): Verdict {
  return judge(unsafeTypeFindings(repoRoot, roots), allowlist.entries, { limit: UNSAFE_LIMIT, maxEntries: allowlist.maxEntries })
}

// process.exit and process.exitCode appear only in the entry files a caller may name.
export function processExitHits(repoRoot: string, roots: readonly string[], allowedFiles: readonly string[]): { file: string; line: number; text: string }[] {
  return roots.flatMap((root) => sourceFiles(join(repoRoot, root))).flatMap((file) => {
    const rel = relative(repoRoot, file).split(BACKSLASH).join(FORWARD_SLASH)
    if (allowedFiles.includes(rel)) return []
    return findProcessExits(parseSource(rel, readFileSync(file, 'utf8'))).map((hit) => ({ file: rel, line: hit.line, text: hit.text }))
  })
}

// process.<member> reads appear only in the files a caller may name.
export function processMemberHits(repoRoot: string, roots: readonly string[], members: readonly string[], allowedFiles: readonly string[]): { file: string; line: number; text: string }[] {
  return roots.flatMap((root) => sourceFiles(join(repoRoot, root))).flatMap((file) => {
    const rel = relative(repoRoot, file).split(BACKSLASH).join(FORWARD_SLASH)
    if (allowedFiles.includes(rel)) return []
    return findProcessMembers(parseSource(rel, readFileSync(file, 'utf8')), members).map((hit) => ({ file: rel, line: hit.line, text: hit.text }))
  })
}
