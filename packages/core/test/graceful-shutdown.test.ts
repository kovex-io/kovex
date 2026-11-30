import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { GracefulShutdown } from '../src/app/shutdown.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { record } from '../../../test-support/values.ts'

const tick = () => new Promise((r) => setImmediate(r))

function make(close: () => Promise<void> = async () => {}) {
  const exits: number[] = []
  const proc = Object.assign(new EventEmitter(), { exits, exit(code?: number): void { exits.push(code ?? 0) } })
  const lines: Record<string, unknown>[] = []
  const log = createLogger({ format: 'json', write: (l) => lines.push(record(JSON.parse(l))) })
  let closes = 0
  const shutdown = new GracefulShutdown({ close: async () => { closes++; await close() }, log, process: proc })
  return { proc, shutdown, lines, closes: () => closes }
}

test('the first signal closes, logs, then exits 0', async () => {
  const t = make()
  t.shutdown.start()
  t.proc.emit('SIGTERM', 'SIGTERM')
  await tick(); await tick()
  assert.equal(t.closes(), 1)
  assert.deepEqual(t.proc.exits, [0])
  assert.ok(t.lines.some((l) => l.msg === 'shutting down' && l.signal === 'SIGTERM'))
})

test('SIGINT is handled the same way', async () => {
  const t = make()
  t.shutdown.start()
  t.proc.emit('SIGINT', 'SIGINT')
  await tick(); await tick()
  assert.deepEqual(t.proc.exits, [0])
})

test('a second signal exits 1 immediately without waiting for close', async () => {
  let release!: () => void
  const t = make(() => new Promise<void>((r) => { release = r }))
  t.shutdown.start()
  t.proc.emit('SIGTERM', 'SIGTERM')
  t.proc.emit('SIGTERM', 'SIGTERM')
  assert.deepEqual(t.proc.exits, [1])
  assert.equal(t.closes(), 1)
  release()
})

test('a failing close exits 1', async () => {
  const t = make(async () => { throw new Error('boom') })
  t.shutdown.start()
  t.proc.emit('SIGTERM', 'SIGTERM')
  await tick(); await tick()
  assert.deepEqual(t.proc.exits, [1])
})

test('stop() removes the listeners and later signals do nothing', async () => {
  const t = make()
  t.shutdown.start()
  assert.equal(t.proc.listenerCount('SIGTERM'), 1)
  assert.equal(t.proc.listenerCount('SIGINT'), 1)
  t.shutdown.stop()
  assert.equal(t.proc.listenerCount('SIGTERM'), 0)
  assert.equal(t.proc.listenerCount('SIGINT'), 0)
  t.proc.emit('SIGTERM', 'SIGTERM')
  await tick()
  assert.equal(t.closes(), 0)
})

test('nothing happens until start() is called', async () => {
  const t = make()
  assert.equal(t.proc.listenerCount('SIGTERM'), 0)
  t.shutdown.stop()
})
