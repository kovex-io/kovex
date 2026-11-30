import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { processExitHits } from '../../../test-support/guards/run.ts'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const ROOTS = ['packages/build/src', 'scripts', 'test-support', 'examples', 'benchmarks'] as const
// The only files that may end the process: the CLI entry, the dev child's entry, three command-line scripts whose
// exit code is their result, and the profiler and cost probe preloads, which exist to exit on SIGINT (`--cpu-prof` writes its file; the probe prints its reading).
const ALLOWED_EXIT_FILES = [
  'packages/build/src/cli.ts',
  'packages/build/src/dev/child-main.ts',
  'benchmarks/run.mjs',
  'scripts/bench-compare.ts',
  'scripts/bench-throughput.mjs',
  'scripts/guard-allowlist.ts',
  'scripts/lib/profile-exit.mjs',
  'scripts/lib/cost-probe.mjs'
] as const

test('process.exit and process.exitCode appear only in the allowed entry files', () => {
  assert.deepEqual(processExitHits(REPO_ROOT, ROOTS, ALLOWED_EXIT_FILES), [])
})
