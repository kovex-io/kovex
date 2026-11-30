import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { terminate } from '../src/dev/terminate.ts'
import { KILL_SIGNAL } from '../src/dev/constants.ts'
import { FakeChild } from './helpers/fake-child.ts'
import { FakeClock } from './helpers/fake-clock.ts'

const STOP = 'SIGTERM'
const TIMEOUT_MS = 500

describe('terminate', () => {
  test('a process that obeys the signal is not killed', async () => {
    const child = new FakeChild({ exitOnKill: true })
    const clock = new FakeClock()
    await terminate(child, { clock, signal: STOP, timeoutMs: TIMEOUT_MS })
    clock.advance(TIMEOUT_MS)
    assert.deepEqual(child.signals, [STOP])
  })

  test('a process that ignores the signal is killed after the timeout', async () => {
    const child = new FakeChild({ exitOnlyOn: KILL_SIGNAL })
    const clock = new FakeClock()
    const terminated = terminate(child, { clock, signal: STOP, timeoutMs: TIMEOUT_MS })
    clock.advance(TIMEOUT_MS)
    await terminated
    assert.deepEqual(child.signals, [STOP, KILL_SIGNAL])
  })

  test('a child that errors while being terminated counts as gone', async () => {
    const child = new FakeChild()
    const done = terminate(child, { clock: new FakeClock(), signal: STOP, timeoutMs: TIMEOUT_MS })
    child.emit('error', new Error('kill EPERM'))
    await done
  })

  test('a process that has already exited resolves at once, with no signal', async () => {
    const child = new FakeChild()
    child.emitExit(0, null)
    await terminate(child, { clock: new FakeClock(), signal: STOP, timeoutMs: TIMEOUT_MS })
    assert.deepEqual(child.signals, [])
  })

  test('a process that was already killed by a signal resolves at once', async () => {
    const child = new FakeChild()
    child.emitExit(null, 'SIGINT')
    await terminate(child, { clock: new FakeClock(), signal: STOP, timeoutMs: TIMEOUT_MS })
    assert.deepEqual(child.signals, [])
  })
})
