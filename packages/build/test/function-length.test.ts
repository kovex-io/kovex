import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { functionLengthVerdict, readAllowlist } from '../../../test-support/guards/run.ts'
import { describeVerdict, type Verdict } from '../../../test-support/guards/allowlist.ts'

const SRC = fileURLToPath(new URL('../src', import.meta.url))
const ALLOWLIST = fileURLToPath(new URL('./guards/function-length.allowlist.json', import.meta.url))

// Describes only the listed kinds of problem, so each test fails with the lines that matter to it.
function problemsOf(kinds: readonly (keyof Verdict)[]): string[] {
  const verdict = functionLengthVerdict(SRC, readAllowlist(ALLOWLIST))
  const selected: Verdict = { added: [], grown: [], notRatcheted: [], mustRemove: [], stale: [], invalid: [] }
  for (const kind of kinds) Object.assign(selected, { [kind]: verdict[kind] })
  return describeVerdict(selected)
}

test('no function in src is over 20 lines unless it is allowlisted', () => {
  assert.deepEqual(problemsOf(['added', 'grown']), [])
})

test('every allowlist entry equals the current length of its function', () => {
  assert.deepEqual(problemsOf(['notRatcheted']), [])
})

test('the allowlist has no stale or removable entries', () => {
  assert.deepEqual(problemsOf(['mustRemove', 'stale', 'invalid']), [])
})
