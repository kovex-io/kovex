import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { processMemberHits } from '../../../test-support/guards/run.ts'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const ROOTS = ['packages/build/src'] as const
const AMBIENT_MEMBERS = ['env', 'stdout'] as const
// The composition roots: they read the real environment and terminal and hand them to everything else.
// The generated entry's text in entry.ts is a string, not code of this package, so it needs no entry here.
const ALLOWED_FILES = ['packages/build/src/cli.ts', 'packages/build/src/dev/child-main.ts'] as const

test('process.env and process.stdout are read only in the composition roots', () => {
  assert.deepEqual(processMemberHits(REPO_ROOT, ROOTS, AMBIENT_MEMBERS, ALLOWED_FILES), [])
})
