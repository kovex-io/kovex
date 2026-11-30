import { test } from 'node:test'
import assert from 'node:assert/strict'
import { provenance } from '../../../scripts/lib/bench-provenance.ts'

test('the commit and a dirty tree are recorded', () => {
  const git = (args: readonly string[]) => (args[0] === 'rev-parse' ? 'abc123\n' : ' M file.ts\n')
  assert.deepEqual(provenance({ git, cpus: () => 8, loadavg: () => [1.5, 1, 1] }), { commit: 'abc123', dirty: true, cpus: 8, load: [1.5, 1, 1] })
})

test('a clean tree is not dirty', () => {
  const git = (args: readonly string[]) => (args[0] === 'rev-parse' ? 'abc123\n' : '')
  assert.equal(provenance({ git, cpus: () => 1, loadavg: () => [0, 0, 0] }).dirty, false)
})
