import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEV_HOST, FORCE_COLOR_ENV, DocsToggle, FORWARDED_SIGNALS, SHUTDOWN_SIGNALS } from '../src/dev/constants.ts'
import { FORCE_COLOR_ENV as CORE_FORCE_COLOR_ENV } from '../../core/src/support/logging/log-format.ts'
import { DocsEnv as CORE_DOCS_ENV } from '../../core/src/plugins/docs/docs.ts'

const SRC_DIR = resolve(fileURLToPath(new URL('../src', import.meta.url)))
const CONSTANTS_FILE = join(SRC_DIR, 'dev', 'constants.ts')
const EXIT_CODE_FILE = join(SRC_DIR, 'exit-code.ts')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return entry.name.endsWith('.ts') ? [path] : []
  })
}

function filesMatching(pattern: RegExp, owner: string): string[] {
  return sourceFiles(SRC_DIR)
    .filter((file) => file !== owner)
    .filter((file) => pattern.test(readFileSync(file, 'utf8')))
    .map((file) => relative(SRC_DIR, file))
}

test('the restart exit code is defined once, in exit-code.ts', () => {
  assert.deepEqual(filesMatching(/\b75\b/, EXIT_CODE_FILE), [])
})

const INLINE_ACTION = /'(hot|restart|ignore)'/
const NODE_STDIO_LINE = /stdio|'pipe'/

function hasInlineAction(source: string): boolean {
  return source.split('\n').some((line) => INLINE_ACTION.test(line) && !NODE_STDIO_LINE.test(line))
}

test('change actions are named constants, not inline strings, in dev modules', () => {
  const devFiles = sourceFiles(join(SRC_DIR, 'dev'))
    .filter((file) => file !== CONSTANTS_FILE)
    .filter((file) => hasInlineAction(readFileSync(file, 'utf8')))
    .map((file) => relative(SRC_DIR, file))
  assert.deepEqual(devFiles, [])
})

test('the build and core name the same colour variable for the dev child', () => {
  assert.equal(FORCE_COLOR_ENV, CORE_FORCE_COLOR_ENV)
})

test('the docs toggle the dev command passes matches the core docs toggle', () => {
  assert.equal(DocsToggle.Variable, CORE_DOCS_ENV.Variable)
  assert.equal(DocsToggle.On, CORE_DOCS_ENV.On)
  assert.equal(DocsToggle.Off, CORE_DOCS_ENV.Off)
})

test('every signal that shuts the supervisor down is forwarded to the child', () => {
  assert.deepEqual([...FORWARDED_SIGNALS].sort(), [...SHUTDOWN_SIGNALS].sort())
})

test('the dev server binds 127.0.0.1', () => {
  assert.equal(DEV_HOST, '127.0.0.1')
})
