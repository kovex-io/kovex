import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sourceFiles } from '../../../../test-support/guards/files.ts'

const SOURCE_ROOT = fileURLToPath(new URL('../../src', import.meta.url)).replace(/[\\/]$/, '')
const RUNTIME_FILES: readonly string[] = ['support/runtime/runtime.ts', 'plugins/static/file-system.ts']
// The process, the clock and the file system used as code. An injected `#process.` field and prose do not match.
const AMBIENT = /(?<![#.\w])process\.[A-Za-z_$]|\bDate\.now\b|\bnew Date\(\s*\)|\bperformance\.now\b|from 'node:fs(?:\/[\w\/]+)?'/

test('only support/runtime/runtime.ts and the static file-system port read the process, the clock and the file system', () => {
  const offenders = sourceFiles(SOURCE_ROOT)
    .filter((file) => !RUNTIME_FILES.some((allowed) => file.endsWith(`/${allowed}`)))
    .filter((file) => AMBIENT.test(readFileSync(file, 'utf8')))
    .map((file) => file.slice(SOURCE_ROOT.length + 1))
  assert.deepEqual(offenders, [])
})
