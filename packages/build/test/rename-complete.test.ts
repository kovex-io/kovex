import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
// The previous project name, split so that this file does not contain it.
const PREVIOUS_NAME = new RegExp(['ko', 'na'].join(''), 'i')
// Plans, specs and handoffs are history and keep the names they were written with.
const HISTORY_PREFIXES: readonly string[] = ['docs/superpowers/']
const GENERATED_FILES: ReadonlySet<string> = new Set(['pnpm-lock.yaml'])
const NUL = '\0'

function projectFiles(): string[] {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: REPO_ROOT, encoding: 'utf8' })
  return listed
    .split(NUL)
    .filter((file) => file.length > 0)
    .filter((file) => !HISTORY_PREFIXES.some((prefix) => file.startsWith(prefix)))
    .filter((file) => !GENERATED_FILES.has(file))
    .filter((file) => existsSync(join(REPO_ROOT, file)))
}

function mentionsPreviousName(file: string): boolean {
  return PREVIOUS_NAME.test(file) || PREVIOUS_NAME.test(readFileSync(join(REPO_ROOT, file), 'utf8'))
}

test('no project file outside the history folder uses the previous project name', () => {
  assert.deepEqual(projectFiles().filter(mentionsPreviousName), [])
})
