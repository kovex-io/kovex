import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Supervisor, nextBackoff } from '../src/dev/supervisor.ts'
import type { SpawnFn } from '../src/dev/ports.ts'
import {
  BACKOFF_RESET_UPTIME_MS,
  BACKOFF_FACTOR,
  ExitCode,
  exitCodeFor,
  FORWARD_KILL_TIMEOUT_MS,
  MAX_BACKOFF_MS,
  KILL_SIGNAL,
  MIN_BACKOFF_MS,
  STOP_SIGNAL,
  STOP_TIMEOUT_MS
} from '../src/dev/constants.ts'
import { FakeChild, type FakeChildOptions } from './helpers/fake-child.ts'
import { FakeClock } from './helpers/fake-clock.ts'
import { FakeSignals } from './helpers/fake-signals.ts'

interface Harness {
  readonly supervisor: Supervisor
  readonly children: FakeChild[]
  readonly clock: FakeClock
  readonly signals: FakeSignals
  readonly lines: string[]
}

function harness(options: FakeChildOptions = {}): Harness {
  const children: FakeChild[] = []
  const clock = new FakeClock()
  const signals = new FakeSignals()
  const lines: string[] = []
  const spawn: SpawnFn = () => {
    const child = new FakeChild(options)
    children.push(child)
    return child
  }
  const supervisor = new Supervisor({
    command: 'kovex-child',
    args: [],
    spawn,
    clock,
    signals,
    onOutput: (line) => lines.push(line)
  })
  return { supervisor, children, clock, signals, lines }
}

function latestChild(h: Harness): FakeChild {
  const child = h.children.at(-1)
  if (child === undefined) throw new Error('no child was spawned')
  return child
}

describe('nextBackoff and exitCodeFor', () => {
  test('nextBackoff doubles from the minimum up to the cap', () => {
    assert.equal(nextBackoff(MIN_BACKOFF_MS, 0), MIN_BACKOFF_MS * BACKOFF_FACTOR)
    assert.equal(nextBackoff(MAX_BACKOFF_MS, 0), MAX_BACKOFF_MS)
  })

  test('nextBackoff resets to the minimum after the reset uptime', () => {
    assert.equal(nextBackoff(MAX_BACKOFF_MS, BACKOFF_RESET_UPTIME_MS), MIN_BACKOFF_MS)
  })

  test('a signal exit maps to 128 plus the signal number (SIGINT is 130)', () => {
    assert.equal(exitCodeFor('SIGINT'), 130)
    assert.equal(exitCodeFor('SIGTERM'), 143)
    assert.equal(exitCodeFor('SIGHUP'), 129)
    assert.equal(exitCodeFor('SIGKILL'), 137)
  })
})

describe('Supervisor', () => {
  test('constructing a Supervisor registers no signal listeners until start()', () => {
    const h = harness()
    assert.equal(h.signals.listenerCount(), 0)
    assert.equal(h.children.length, 0)
  })

  test('a crash restarts after the backoff, not before', () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).emitExit(1, null)

    h.clock.advance(MIN_BACKOFF_MS * BACKOFF_FACTOR - 1)
    assert.equal(h.children.length, 1, 'no restart before the backoff elapses')

    h.clock.advance(1)
    assert.equal(h.children.length, 2, 'restart exactly when the backoff elapses')
  })

  test('EXIT_RESTART restarts at once with no backoff', () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).emitExit(ExitCode.Restart, null)
    assert.equal(h.children.length, 2)
  })

  test('a usage exit stops supervision with that code instead of restarting', async () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).emitExit(ExitCode.Usage, null)
    assert.equal(h.children.length, 1, 'a usage error is not retried')
    assert.equal(await h.supervisor.done, ExitCode.Usage)
  })

  test('a second interrupt kills the child', () => {
    const h = harness()
    h.supervisor.start()
    h.signals.emit('SIGINT')
    h.signals.emit('SIGINT')
    assert.deepEqual(latestChild(h).signals, ['SIGINT', KILL_SIGNAL])
  })

  test('a child that ignores a forwarded SIGTERM is killed after the timeout, and supervision ends', async () => {
    const h = harness({ exitOnlyOn: KILL_SIGNAL })
    h.supervisor.start()
    h.signals.emit('SIGTERM')

    h.clock.advance(FORWARD_KILL_TIMEOUT_MS - 1)
    assert.deepEqual(latestChild(h).signals, ['SIGTERM'])

    h.clock.advance(1)
    assert.deepEqual(latestChild(h).signals, ['SIGTERM', KILL_SIGNAL])
    assert.equal(await h.supervisor.done, exitCodeFor(KILL_SIGNAL))
  })

  test('a child that obeys a forwarded signal is not killed later', async () => {
    const h = harness()
    h.supervisor.start()
    h.signals.emit('SIGTERM')
    latestChild(h).emitExit(0, null)
    h.clock.advance(FORWARD_KILL_TIMEOUT_MS)
    assert.deepEqual(latestChild(h).signals, ['SIGTERM'])
  })

  test('Ctrl+C while waiting to restart ends supervision at once, and no restart follows', async () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).emitExit(1, null)
    h.signals.emit('SIGINT')
    assert.equal(await h.supervisor.done, ExitCode.Interrupted)
    h.clock.advance(MAX_BACKOFF_MS)
    assert.equal(h.children.length, 1, 'no restart after the interrupt')
  })

  test('SIGTERM during a restart wait exits 143', async () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).emitExit(1, null)
    h.signals.emit('SIGTERM')
    assert.equal(await h.supervisor.done, ExitCode.Terminated)
  })

  test('SIGINT during a restart wait exits 130', async () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).emitExit(1, null)
    h.signals.emit('SIGINT')
    assert.equal(await h.supervisor.done, ExitCode.Interrupted)
  })

  test('done resolves 130 after a forwarded SIGINT, even when the child exits cleanly', async () => {
    const h = harness()
    h.supervisor.start()
    h.signals.emit('SIGINT')
    latestChild(h).emitExit(0, null)
    assert.equal(await h.supervisor.done, ExitCode.Interrupted)
  })

  test('SIGTERM with a live child that exits cleanly exits 143', async () => {
    const h = harness()
    h.supervisor.start()
    h.signals.emit('SIGTERM')
    latestChild(h).emitExit(ExitCode.Terminated, null)
    assert.equal(await h.supervisor.done, ExitCode.Terminated)
  })

  test('stop() clears the pending restart timer and removes signal listeners', async () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).emitExit(1, null)
    await h.supervisor.stop()

    h.clock.advance(BACKOFF_RESET_UPTIME_MS * BACKOFF_FACTOR)
    assert.equal(h.children.length, 1, 'no restart after stop()')
    assert.equal(h.signals.listenerCount(), 0)
  })

  test('stop() sends one SIGINT to a running child and resolves done with 0', async () => {
    const h = harness({ exitOnKill: true })
    h.supervisor.start()
    await h.supervisor.stop()
    assert.deepEqual(latestChild(h).signals, ['SIGINT'])
    assert.equal(await h.supervisor.done, ExitCode.Ok)
  })

  test('a child that ignores the stop signal is killed after the timeout', async () => {
    const h = harness({ exitOnlyOn: KILL_SIGNAL })
    h.supervisor.start()
    let stopped = false
    const stopping = h.supervisor.stop().then(() => { stopped = true })

    h.clock.advance(STOP_TIMEOUT_MS - 1)
    await Promise.resolve()
    assert.deepEqual(latestChild(h).signals, [STOP_SIGNAL])
    assert.equal(stopped, false, 'stop() waits for the exit')

    h.clock.advance(1)
    await stopping
    assert.deepEqual(latestChild(h).signals, [STOP_SIGNAL, KILL_SIGNAL])
  })

  test('a spawn error ends supervision with code 1', async () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).emit('error', new Error('spawn failed'))
    assert.equal(await h.supervisor.done, ExitCode.Failure)
  })

  test('stderr lines reach onOutput', () => {
    const h = harness()
    h.supervisor.start()
    latestChild(h).stderr.emit('data', Buffer.from('EADDRINUSE\n'))
    assert.deepEqual(h.lines, ['EADDRINUSE'])
  })

  test('output split mid-line is emitted as one line, and the tail is emitted at exit', () => {
    const h = harness()
    h.supervisor.start()
    const child = latestChild(h)
    child.stdout.emit('data', Buffer.from('par'))
    child.stdout.emit('data', Buffer.from('tial\nlast'))
    child.emitExit(ExitCode.Ok, null)
    assert.deepEqual(h.lines, ['partial', 'last'])
  })
})
