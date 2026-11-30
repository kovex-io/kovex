import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { processExitHits } from '../../../test-support/guards/run.ts'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const ROOTS = ['packages/core/src'] as const
// The only files that may end the process: the CLI entry and the dev child's entry.
const ALLOWED_EXIT_FILES = [] as const

test('process.exit and process.exitCode appear only in the allowed entry files', () => {
  assert.deepEqual(processExitHits(REPO_ROOT, ROOTS, ALLOWED_EXIT_FILES), [])
})
