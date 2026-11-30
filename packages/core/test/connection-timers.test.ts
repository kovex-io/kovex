import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ConnectionTimers } from '../src/server/connection-timers.ts'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function make(overrides: Partial<{ headersMs: number; requestMs: number; idleMs: number; drainMs: number }> = {}) {
  const events: string[] = []
  const timers = new ConnectionTimers(
    { headersMs: 20, requestMs: 60, idleMs: 20, drainMs: 20, ...overrides },
    { headers: () => events.push('headers'), request: () => events.push('request'), idle: () => events.push('idle'), drain: () => events.push('drain') }
  )
  return { timers, events }
}

const PHASE_TIMERS = { headersMs: 100, requestMs: 300, idleMs: 50, drainMs: 300 }
const BEFORE_HEADERS_MS = 150
const AFTER_REQUEST_MS = 360
const WITHIN_IDLE_MS = 60

test('messageStarted fires headers then request timeouts', async () => {
  const { timers, events } = make()
  timers.messageStarted()
  assert.equal(timers.phase, 'head')
  await sleep(120)
  assert.deepEqual(events, ['headers', 'request'])
  timers.clearAll()
})

test('headParsed leaves only the request timeout', async () => {
  const { timers, events } = make()
  timers.messageStarted()
  timers.headParsed()
  await sleep(120)
  assert.deepEqual(events, ['request'])
  timers.clearAll()
})

test('messageEnded cancels both and returns to idle', async () => {
  const { timers, events } = make()
  timers.messageStarted()
  timers.messageEnded()
  assert.equal(timers.phase, 'idle')
  await sleep(120)
  assert.deepEqual(events, [])
})

test('the headers timer does not fire once the head is parsed', async () => {
  const { timers, events } = make(PHASE_TIMERS)
  timers.messageStarted()
  timers.headParsed()
  await sleep(BEFORE_HEADERS_MS)
  assert.equal(events.filter((e) => e === 'headers').length, 0)
  timers.clearAll()
})

test('messageStarted in the body phase does not re-arm the headers timer', async () => {
  const { timers, events } = make(PHASE_TIMERS)
  timers.messageStarted()
  timers.headParsed()
  timers.messageStarted()
  await sleep(BEFORE_HEADERS_MS)
  assert.equal(events.filter((e) => e === 'headers').length, 0)
  timers.clearAll()
})

test('the request timer still bounds the body', async () => {
  const { timers, events } = make(PHASE_TIMERS)
  timers.messageStarted()
  timers.headParsed()
  await sleep(AFTER_REQUEST_MS)
  assert.equal(events.filter((e) => e === 'request').length, 1)
  timers.clearAll()
})

test('a head parsed straight from idle arms the request timer', async () => {
  const { timers, events } = make(PHASE_TIMERS)
  timers.headParsed()
  await sleep(AFTER_REQUEST_MS)
  assert.equal(events.filter((e) => e === 'request').length, 1)
  assert.equal(events.filter((e) => e === 'headers').length, 0)
  timers.clearAll()
})

test('startIdle does nothing while a message is being read', async () => {
  const { timers, events } = make(PHASE_TIMERS)
  timers.messageStarted()
  timers.startIdle()
  await sleep(WITHIN_IDLE_MS)
  assert.equal(events.filter((e) => e === 'idle').length, 0)
  timers.messageEnded()
  timers.startIdle()
  await sleep(WITHIN_IDLE_MS)
  assert.equal(events.filter((e) => e === 'idle').length, 1)
  timers.clearAll()
})

test('idle and drain timers fire and can be cleared', async () => {
  const { timers, events } = make()
  timers.startIdle(); timers.startDrain()
  await sleep(60)
  assert.deepEqual(events.sort(), ['drain', 'idle'])
  events.length = 0
  timers.startIdle(); timers.clearIdle(); timers.startDrain(); timers.clearDrain()
  await sleep(60)
  assert.deepEqual(events, [])
})

test('startIdle restarts rather than stacking timers', async () => {
  const { timers, events } = make({ idleMs: 40 })
  timers.startIdle()
  await sleep(25)
  timers.startIdle()
  await sleep(25)
  assert.deepEqual(events, [])
  await sleep(40)
  assert.deepEqual(events, ['idle'])
})

test('clearAll cancels everything', async () => {
  const { timers, events } = make()
  timers.messageStarted(); timers.startIdle(); timers.startDrain()
  timers.clearAll()
  await sleep(120)
  assert.deepEqual(events, [])
})

const DISABLED = 0
const LONGER_THAN_ANY_ZERO_TIMER_MS = 30

test('a headers and request timeout of 0 arms no timer', async () => {
  const { timers, events } = make({ headersMs: DISABLED, requestMs: DISABLED })
  timers.messageStarted()
  await sleep(LONGER_THAN_ANY_ZERO_TIMER_MS)
  assert.deepEqual(events, [])
  timers.clearAll()
})

test('an idle timeout of 0 arms no timer', async () => {
  const { timers, events } = make({ idleMs: DISABLED })
  timers.startIdle()
  await sleep(LONGER_THAN_ANY_ZERO_TIMER_MS)
  assert.deepEqual(events, [])
})

test('a drain timeout of 0 arms no timer', async () => {
  const { timers, events } = make({ drainMs: DISABLED })
  timers.startDrain()
  await sleep(LONGER_THAN_ANY_ZERO_TIMER_MS)
  assert.deepEqual(events, [])
})
