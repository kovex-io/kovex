import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MemorySessionStore } from '../src/plugins/session/index.ts'
import { PRINCIPAL_SESSION_KEY } from '../src/plugins/session/session.ts'

const TTL_MS = 1_000
const MAX_SESSIONS = 2
const SIGNED_IN = { [PRINCIPAL_SESSION_KEY]: { subject: 'alice', claims: {} } }

function clock(): { now: () => number; advance: (ms: number) => void } {
  let current = 0
  return { now: () => current, advance: (ms) => { current += ms } }
}

test('a session past its ttl is gone', async () => {
  const time = clock()
  const store = new MemorySessionStore({ now: time.now })
  await store.set('a', { user: 'alice' }, TTL_MS)
  time.advance(TTL_MS - 1)
  assert.deepEqual(await store.get('a'), { user: 'alice' })
  time.advance(1)
  assert.equal(await store.get('a'), undefined)
})

test('a full store evicts the least recently used session', async () => {
  const store = new MemorySessionStore({ maxSessions: MAX_SESSIONS })
  await store.set('a', { n: 1 }, TTL_MS)
  await store.set('b', { n: 2 }, TTL_MS)
  await store.get('a')
  await store.set('c', { n: 3 }, TTL_MS)
  assert.equal(await store.get('b'), undefined)
  assert.deepEqual(await store.get('a'), { n: 1 })
  assert.deepEqual(await store.get('c'), { n: 3 })
})

test('rewriting a session does not evict another one', async () => {
  const store = new MemorySessionStore({ maxSessions: MAX_SESSIONS })
  await store.set('a', { n: 1 }, TTL_MS)
  await store.set('b', { n: 2 }, TTL_MS)
  await store.set('b', { n: 3 }, TTL_MS)
  assert.deepEqual(await store.get('a'), { n: 1 })
  assert.deepEqual(await store.get('b'), { n: 3 })
})

test('a read value is a copy: changing it does not change the stored one', async () => {
  const store = new MemorySessionStore()
  await store.set('a', { cart: { items: ['x'] } }, TTL_MS)
  const read = await store.get('a')
  assert.ok(read !== undefined)
  const cart = read.cart
  assert.ok(typeof cart === 'object' && cart !== null && 'items' in cart && Array.isArray(cart.items))
  cart.items.push('hacked')
  assert.deepEqual(await store.get('a'), { cart: { items: ['x'] } })
})

test('a written value is a copy: changing it afterwards does not change the stored one', async () => {
  const store = new MemorySessionStore()
  const given: { list: string[] } = { list: ['x'] }
  await store.set('a', given, TTL_MS)
  given.list.push('hacked')
  assert.deepEqual(await store.get('a'), { list: ['x'] })
})

test('a delete removes the session and an unknown id is ignored', async () => {
  const store = new MemorySessionStore()
  await store.set('a', { n: 1 }, TTL_MS)
  await store.delete('a')
  await store.delete('never-set')
  assert.equal(await store.get('a'), undefined)
})

test('a store of no sessions is refused', () => {
  assert.throws(() => new MemorySessionStore({ maxSessions: 0 }), RangeError)
})

test('replaceIfPresent does not create a session that is missing', async () => {
  const store = new MemorySessionStore()
  assert.equal(await store.replaceIfPresent('a', { n: 1 }, TTL_MS), false)
  assert.equal(await store.get('a'), undefined)
})

test('replaceIfPresent updates a session that is present, keeping a copy', async () => {
  const store = new MemorySessionStore()
  await store.set('a', { n: 1 }, TTL_MS)
  const given = { n: 2 }
  assert.equal(await store.replaceIfPresent('a', given, TTL_MS), true)
  given.n = 3
  assert.deepEqual(await store.get('a'), { n: 2 })
})

test('replaceIfPresent does not revive an expired session', async () => {
  const time = clock()
  const store = new MemorySessionStore({ now: time.now })
  await store.set('a', { n: 1 }, TTL_MS)
  time.advance(TTL_MS)
  assert.equal(await store.replaceIfPresent('a', { n: 2 }, TTL_MS), false)
  assert.equal(await store.get('a'), undefined)
})

test('replaceIfPresent counts as use for eviction and never evicts another session', async () => {
  const store = new MemorySessionStore({ maxSessions: MAX_SESSIONS })
  await store.set('a', { n: 1 }, TTL_MS)
  await store.set('b', { n: 2 }, TTL_MS)
  await store.replaceIfPresent('a', { n: 3 }, TTL_MS)
  await store.set('c', { n: 4 }, TTL_MS)
  assert.equal(await store.get('b'), undefined)
  assert.deepEqual(await store.get('a'), { n: 3 })
})

test('moveIfPresent does not create a session when the old id is missing', async () => {
  const store = new MemorySessionStore()
  assert.equal(await store.moveIfPresent('a', 'b', { n: 1 }, TTL_MS), false)
  assert.equal(await store.get('b'), undefined)
})

test('moveIfPresent does not move an expired session', async () => {
  const time = clock()
  const store = new MemorySessionStore({ now: time.now })
  await store.set('a', { n: 1 }, TTL_MS)
  time.advance(TTL_MS)
  assert.equal(await store.moveIfPresent('a', 'b', { n: 2 }, TTL_MS), false)
  assert.equal(await store.get('b'), undefined)
})

test('moveIfPresent puts the data under the new id and deletes the old id', async () => {
  const store = new MemorySessionStore()
  await store.set('a', { n: 1 }, TTL_MS)
  assert.equal(await store.moveIfPresent('a', 'b', { n: 2 }, TTL_MS), true)
  assert.equal(await store.get('a'), undefined)
  assert.deepEqual(await store.get('b'), { n: 2 })
})

test('moveIfPresent keeps a copy of what it is given, and get returns copies', async () => {
  const store = new MemorySessionStore()
  await store.set('a', { n: 1 }, TTL_MS)
  const given = { n: 2 }
  await store.moveIfPresent('a', 'b', given, TTL_MS)
  given.n = 3
  const first = await store.get('b')
  assert.deepEqual(first, { n: 2 })
  Object.assign(first ?? {}, { n: 9 })
  assert.deepEqual(await store.get('b'), { n: 2 })
})

test('moveIfPresent gives the new id the new ttl', async () => {
  const time = clock()
  const store = new MemorySessionStore({ now: time.now })
  await store.set('a', { n: 1 }, TTL_MS)
  time.advance(TTL_MS - 1)
  await store.moveIfPresent('a', 'b', { n: 1 }, TTL_MS)
  time.advance(TTL_MS - 1)
  assert.deepEqual(await store.get('b'), { n: 1 })
})

test('moveIfPresent makes the new id the most recently used and never evicts another session', async () => {
  const store = new MemorySessionStore({ maxSessions: MAX_SESSIONS })
  await store.set('a', { n: 1 }, TTL_MS)
  await store.set('b', { n: 2 }, TTL_MS)
  await store.moveIfPresent('a', 'c', { n: 3 }, TTL_MS)
  await store.set('d', { n: 4 }, TTL_MS)
  assert.equal(await store.get('b'), undefined)
  assert.deepEqual(await store.get('c'), { n: 3 })
})

test('moveIfPresent on a full store keeps every other session', async () => {
  const store = new MemorySessionStore({ maxSessions: MAX_SESSIONS })
  await store.set('a', { n: 1 }, TTL_MS)
  await store.set('b', { n: 2 }, TTL_MS)
  await store.moveIfPresent('a', 'c', { n: 3 }, TTL_MS)
  assert.deepEqual(await store.get('b'), { n: 2 })
  assert.deepEqual(await store.get('c'), { n: 3 })
  assert.equal(await store.get('a'), undefined)
})

test('a full store evicts an anonymous session before a signed-in one', async () => {
  const store = new MemorySessionStore({ maxSessions: MAX_SESSIONS })
  await store.set('a', SIGNED_IN, TTL_MS)
  await store.set('b', {}, TTL_MS)
  await store.set('c', {}, TTL_MS)
  assert.notEqual(await store.get('a'), undefined)
  assert.equal(await store.get('b'), undefined)
})

test('a full store of signed-in sessions evicts the least recently used one', async () => {
  const store = new MemorySessionStore({ maxSessions: MAX_SESSIONS })
  await store.set('a', SIGNED_IN, TTL_MS)
  await store.set('b', SIGNED_IN, TTL_MS)
  await store.set('c', SIGNED_IN, TTL_MS)
  assert.equal(await store.get('a'), undefined)
  assert.notEqual(await store.get('b'), undefined)
})

test('a session that gains a principal is no longer evicted as anonymous', async () => {
  const store = new MemorySessionStore({ maxSessions: MAX_SESSIONS })
  await store.set('a', {}, TTL_MS)
  await store.replaceIfPresent('a', SIGNED_IN, TTL_MS)
  await store.set('b', {}, TTL_MS)
  await store.set('c', {}, TTL_MS)
  assert.notEqual(await store.get('a'), undefined)
})
