import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { sourceFiles } from '../../../test-support/guards/files.ts'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url)).replace(/[\\/]$/, '')
const ROOTS = ['packages', 'scripts', 'test-support', 'benchmarks', 'examples'] as const
// Paths that stay on the developer's machine. A test that reads one fails on a clean checkout.
const LOCAL_ONLY_PATHS = ['docs/superpowers', '.superpowers', '.claude/settings.local.json'] as const
// The .gitignore lines that keep them local. Everything under .claude is local except the shared skills.
const LOCAL_ONLY_PATTERNS = ['docs/superpowers', '.superpowers', '.claude/*'] as const
const SHARED_CLAUDE_SKILLS = '!.claude/skills'
const SELF = 'packages/build/test/tracked-inputs.test.ts'
// Files that name a local-only directory to keep it out of a package or a scan, and never read it.
const NAMES_WITHOUT_READING: readonly string[] = ['packages/build/test/rename-complete.test.ts']

const gitignoreLines = (): string[] =>
  readFileSync(join(REPO_ROOT, '.gitignore'), 'utf8').split('\n').map((line) => line.trim().replace(/\/$/, ''))

test('the local-only paths are git-ignored', () => {
  const ignored = gitignoreLines()
  for (const pattern of LOCAL_ONLY_PATTERNS) assert.ok(ignored.includes(pattern), `${pattern} is not in .gitignore`)
})

test('the shared Claude skills are tracked', () => {
  assert.ok(gitignoreLines().includes(SHARED_CLAUDE_SKILLS), `${SHARED_CLAUDE_SKILLS} is not in .gitignore`)
})

test('no test or script names a git-ignored path', () => {
  const offenders = ROOTS.flatMap((root) => sourceFiles(join(REPO_ROOT, root)))
    .map((file) => relative(REPO_ROOT, file))
    .filter((file) => file !== SELF && !NAMES_WITHOUT_READING.includes(file))
    .filter((file) => LOCAL_ONLY_PATHS.some((path) => readFileSync(join(REPO_ROOT, file), 'utf8').includes(path)))
  assert.deepEqual(offenders, [])
})
