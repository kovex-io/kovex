import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { readAllowlist, unsafeTypesVerdict } from '../../../test-support/guards/run.ts'
import { describeVerdict, type Verdict } from '../../../test-support/guards/allowlist.ts'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const ALLOWLIST = fileURLToPath(new URL('./guards/no-unsafe-types.allowlist.json', import.meta.url))
const ROOTS = ['packages/build/src', 'packages/build/test', 'scripts', 'test-support', 'examples'] as const

// Describes only the listed kinds of problem, so each test fails with the lines that matter to it.
function problemsOf(kinds: readonly (keyof Verdict)[]): string[] {
  const verdict = unsafeTypesVerdict(REPO_ROOT, ROOTS, readAllowlist(ALLOWLIST))
  const selected: Verdict = { added: [], grown: [], notRatcheted: [], mustRemove: [], stale: [], invalid: [] }
  for (const kind of kinds) Object.assign(selected, { [kind]: verdict[kind] })
  return describeVerdict(selected)
}

test('no unsafe types beyond the allowlist', () => {
  assert.deepEqual(problemsOf(['added', 'grown']), [])
})

test('every allowlist entry equals the current count of its rule in its file', () => {
  assert.deepEqual(problemsOf(['notRatcheted']), [])
})

test('the allowlist has no stale or removable entries', () => {
  assert.deepEqual(problemsOf(['mustRemove', 'stale', 'invalid']), [])
})
