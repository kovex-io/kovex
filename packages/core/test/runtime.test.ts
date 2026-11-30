import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { Kovex } from '../src/app/app.ts'
import { Docs, DocsEnv } from '../src/plugins/docs/docs.ts'
import { FORMAT_ENV, JSON_FORMAT } from '../src/support/logging/log-format.ts'
import { LogField } from '../src/support/logging/log-event.ts'
import { systemRuntime, type Runtime } from '../src/support/runtime/runtime.ts'

function recordingRuntime(env: Runtime['env'], now = 0): { runtime: Runtime; written: string[] } {
  const written: string[] = []
  return { runtime: { now: () => now, monotonic: () => now, env, stdout: { write: (text) => written.push(text) }, exists: () => false }, written }
}

test('the logger writes to the injected stdout with the injected time', () => {
  const { runtime, written } = recordingRuntime({ [FORMAT_ENV]: JSON_FORMAT })
  const app = new Kovex({ runtime })
  app.log.info('x')
  assert.equal(written.length, 1)
  const record: Record<string, unknown> = JSON.parse(written[0] ?? '')
  assert.equal(record[LogField.Time], 0)
  assert.equal(record[LogField.Message], 'x')
})

test('dev mode is read from the injected env, not the ambient one', () => {
  const { runtime } = recordingRuntime({ NODE_ENV: 'development' })
  assert.equal(new Kovex({ runtime }).dev, true)
  assert.equal(new Kovex({ runtime: recordingRuntime({}).runtime }).dev, false)
})

test('Docs reads its toggle from the injected env', () => {
  const info = { title: 'T', version: '1' }
  const on = new Kovex({ dev: false, runtime: recordingRuntime({ [DocsEnv.Variable]: DocsEnv.On }).runtime })
  const off = new Kovex({ dev: false, runtime: recordingRuntime({}).runtime })
  assert.equal(on.install(Docs, { info }).routes().length, 2)
  assert.equal(off.install(Docs, { info }).routes().length, 0)
})

test('the system runtime reads the real clock, environment and standard output', () => {
  const before = Date.now()
  assert.ok(systemRuntime.now() >= before)
  assert.equal(systemRuntime.env, process.env)
  assert.equal(systemRuntime.stdout, process.stdout)
  assert.equal(systemRuntime.exists, existsSync)
  assert.ok(Number.isFinite(systemRuntime.monotonic()))
})
