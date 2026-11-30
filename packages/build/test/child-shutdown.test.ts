import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { installShutdown } from '../src/dev/child-shutdown.ts'
import { ExitCode, SHUTDOWN_SIGNALS } from '../src/dev/constants.ts'
import { FakeSignals } from './helpers/fake-signals.ts'

interface Harness {
  readonly signals: FakeSignals
  readonly exits: number[]
  readonly stops: PromiseWithResolvers<void>[]
}

function harness(): Harness {
  const signals = new FakeSignals()
  const exits: number[] = []
  const stops: PromiseWithResolvers<void>[] = []
  const stop = (): Promise<void> => {
    const pending = Promise.withResolvers<void>()
    stops.push(pending)
    return pending.promise
  }
  installShutdown({ signals, stop, exit: (code) => exits.push(code) })
  return { signals, exits, stops }
}

function settled(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve))
}

describe('installShutdown', () => {
  const expectedExit: Record<(typeof SHUTDOWN_SIGNALS)[number], number> = {
    SIGTERM: 143,
    SIGINT: 130,
    SIGHUP: 129
  }
  for (const signal of SHUTDOWN_SIGNALS) {
    const expected = expectedExit[signal]
    test(`the first signal stops, then exits ${expected} (${signal})`, async () => {
      const h = harness()
      h.signals.emit(signal)
      await settled()
      assert.deepEqual(h.exits, [], 'no exit before the stop has finished')

      h.stops[0]?.resolve()
      await settled()
      assert.deepEqual(h.exits, [expected])
    })
  }

  test('the dev child exits 143 on SIGTERM', async () => {
    const h = harness()
    h.signals.emit('SIGTERM')
    h.stops[0]?.resolve()
    await settled()
    assert.deepEqual(h.exits, [ExitCode.Terminated])
  })

  test('a second signal during the stop does not stop twice', async () => {
    const h = harness()
    h.signals.emit('SIGTERM')
    h.signals.emit('SIGINT')
    h.stops[0]?.resolve()
    await settled()
    assert.equal(h.stops.length, 1)
    assert.deepEqual(h.exits, [ExitCode.Terminated])
  })

  test('a failing stop still exits', async () => {
    const h = harness()
    h.signals.emit('SIGTERM')
    h.stops[0]?.reject(new Error('close failed'))
    await settled()
    assert.deepEqual(h.exits, [ExitCode.Terminated])
  })
})
