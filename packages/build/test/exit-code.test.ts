import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ExitCode, exitCodeFor } from '../src/exit-code.ts'

test('the signal exit codes follow the shell convention and are literal types', () => {
  const interrupted: 130 = ExitCode.Interrupted
  const terminated: 143 = ExitCode.Terminated
  assert.equal(ExitCode.Interrupted, exitCodeFor('SIGINT'))
  assert.equal(ExitCode.Terminated, exitCodeFor('SIGTERM'))
  assert.equal(interrupted, 130)
  assert.equal(terminated, 143)
})
