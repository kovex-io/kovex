import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ProjectRootNotFound } from '../src/dev/project-root.ts'
import { isRepeatableStartupFailure } from '../src/dev/startup-failure.ts'

test('a missing project root is a failure that a restart cannot fix', () => {
  assert.equal(isRepeatableStartupFailure(new ProjectRootNotFound('/nowhere/app.ts')), true)
})

test('an ordinary error from the app is not', () => {
  assert.equal(isRepeatableStartupFailure(new Error('boom')), false)
})
