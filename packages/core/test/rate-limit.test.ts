import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { systemRuntime } from '../src/support/runtime/runtime.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { RateLimit, MemoryRateLimitStore, type RateLimitConfig } from '../src/plugins/rate-limit/rate-limit.ts'
import { ipKey } from '../src/plugins/rate-limit/ip-key.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { ofWrongType } from '../../../test-support/values.ts'

const MAX = 3
const WINDOW_MS = 10_000
const START_MS = 1_000_000
const SPOOFED = '203.0.113.9'
const OTHER_SPOOFED = '203.0.113.10'
const FORWARDED = 'x-forwarded-for'
const KEY_HEADER = 'x-key'
const STORE_CAP = 100
const DISTINCT_KEYS = 20_000

interface Harness {
  get: (headers?: Record<string, string>) => Promise<Response>
  send: (method: HttpMethod, headers?: Record<string, string>) => Promise<Response>
  advance: (ms: number) => void
}

async function withServer(config: Partial<RateLimitConfig>, run: (h: Harness) => Promise<void>): Promise<void> {
  let now = START_MS
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(RateLimit, { max: MAX, windowMs: WINDOW_MS, clock: () => now, ...config })
  app.get('/ok', () => 'fine').post('/ok', () => 'fine').patch('/ok', () => 'fine').delete('/ok', () => 'fine')
  const { port } = await app.listen(0)
  const send = (method: HttpMethod, headers: Record<string, string> = {}): Promise<Response> =>
    fetch(`http://127.0.0.1:${port}/ok`, { method, headers })
  try {
    await run({
      get: (headers = {}) => send(HttpMethod.GET, headers),
      send,
      advance: (ms) => { now += ms }
    })
  } finally {
    await app.close()
  }
}

async function exhaust(h: Harness, headers: Record<string, string> = {}): Promise<void> {
  for (let i = 0; i < MAX; i++) assert.equal((await h.get(headers)).status, 200)
}

test('the window is measured on the runtime clock', async () => {
  let now = START_MS
  const runtime = { ...systemRuntime, now: () => now }
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false, runtime })
  app.install(RateLimit, { max: 1, windowMs: WINDOW_MS })
  app.get('/ok', () => 'fine')
  const { port } = await app.listen(0)
  try {
    const status = async (): Promise<number> => (await fetch(`http://127.0.0.1:${port}/ok`)).status
    assert.equal(await status(), 200)
    assert.equal(await status(), 429)
    now += WINDOW_MS
    assert.equal(await status(), 200)
  } finally {
    await app.close()
  }
})

test('the request after max in a window is 429 problem+json with Retry-After', async () => {
  await withServer({}, async (h) => {
    await exhaust(h)
    const r = await h.get()
    assert.equal(r.status, 429)
    assert.match(r.headers.get('content-type') ?? '', /application\/problem\+json/)
    assert.equal(r.headers.get('retry-after'), '10')
    assert.equal(r.headers.get('ratelimit-limit'), String(MAX))
    assert.equal(r.headers.get('ratelimit-remaining'), '0')
    assert.equal(r.headers.get('ratelimit-reset'), '10')
  })
})

test('allowed replies report the remaining budget', async () => {
  await withServer({}, async (h) => {
    const r = await h.get()
    assert.equal(r.headers.get('ratelimit-limit'), String(MAX))
    assert.equal(r.headers.get('ratelimit-remaining'), String(MAX - 1))
  })
})

test('Retry-After is whole seconds, rounded up', async () => {
  await withServer({}, async (h) => {
    await exhaust(h)
    h.advance(WINDOW_MS - 1500)
    assert.equal((await h.get()).headers.get('retry-after'), '2')
  })
})

test('the window resets after windowMs', async () => {
  await withServer({}, async (h) => {
    await exhaust(h)
    assert.equal((await h.get()).status, 429)
    h.advance(WINDOW_MS)
    assert.equal((await h.get()).status, 200)
  })
})

test('two keys count separately', async () => {
  await withServer({ key: (ctx) => ctx.headers[KEY_HEADER] ?? '' }, async (h) => {
    await exhaust(h, { [KEY_HEADER]: 'a' })
    assert.equal((await h.get({ [KEY_HEADER]: 'a' })).status, 429)
    assert.equal((await h.get({ [KEY_HEADER]: 'b' })).status, 200)
  })
})

test('a spoofed x-forwarded-for does not change the key by default', async () => {
  await withServer({}, async (h) => {
    await exhaust(h, { [FORWARDED]: SPOOFED })
    assert.equal((await h.get({ [FORWARDED]: OTHER_SPOOFED })).status, 429)
  })
})

test('a client cannot choose its key by sending its own x-forwarded-for', async () => {
  await withServer({ max: 3, windowMs: 60_000, trustProxy: 1 }, async (h) => {
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) statuses.push((await h.get({ [FORWARDED]: `10.9.9.${i}, ${SPOOFED}` })).status)
    assert.deepEqual(statuses, [200, 200, 200, 429, 429, 429])
  })
})

test('two proxies: the key is the second entry from the right', async () => {
  await withServer({ trustProxy: 2 }, async (h) => {
    for (const first of ['1.1.1.1', '1.1.1.2', '1.1.1.3']) {
      assert.equal((await h.get({ [FORWARDED]: `${first}, 198.51.100.7, 10.0.0.2` })).status, 200)
    }
    assert.equal((await h.get({ [FORWARDED]: '1.1.1.4, 198.51.100.7, 10.0.0.2' })).status, 429)
    assert.equal((await h.get({ [FORWARDED]: '1.1.1.1, 198.51.100.8, 10.0.0.2' })).status, 200)
  })
})

test('a list shorter than the hop count falls back to the socket address', async () => {
  await withServer({ trustProxy: 2 }, async (h) => {
    await exhaust(h, { [FORWARDED]: SPOOFED })
    assert.equal((await h.get({ [FORWARDED]: OTHER_SPOOFED })).status, 429)
    assert.equal((await h.get()).status, 429)
  })
})

test('MemoryRateLimitStore never holds more than maxKeys entries', () => {
  const store = new MemoryRateLimitStore(STORE_CAP)
  for (let i = 0; i < DISTINCT_KEYS; i++) store.hit(`k${i}`, WINDOW_MS, START_MS)
  assert.equal(store.size, STORE_CAP)
})

test('MemoryRateLimitStore counts within a window and restarts after it', () => {
  const store = new MemoryRateLimitStore()
  assert.equal(store.hit('a', WINDOW_MS, START_MS).count, 1)
  const second = store.hit('a', WINDOW_MS, START_MS + 1)
  assert.deepEqual(second, { count: 2, resetAtMs: START_MS + WINDOW_MS })
  assert.equal(store.hit('a', WINDOW_MS, START_MS + WINDOW_MS).count, 1)
})

test('a returned decision is not changed by a later hit on the same key', () => {
  const store = new MemoryRateLimitStore()
  const first = store.hit('a', WINDOW_MS, START_MS)
  const second = store.hit('a', WINDOW_MS, START_MS)
  store.hit('a', WINDOW_MS, START_MS)
  assert.equal(first.count, 1)
  assert.equal(second.count, 2)
})

test('with one trusted proxy the last hop is the key, apart from the socket address', async () => {
  await withServer({ trustProxy: 1 }, async (h) => {
    await exhaust(h, { [FORWARDED]: SPOOFED })
    assert.equal((await h.get()).status, 200)
  })
})

test('an entry that is not an IP falls back to the socket address', async () => {
  await withServer({ trustProxy: 1 }, async (h) => {
    await exhaust(h, { [FORWARDED]: `${SPOOFED}, garbage-one` })
    assert.equal((await h.get({ [FORWARDED]: `${OTHER_SPOOFED}, garbage-two` })).status, 429)
    assert.equal((await h.get()).status, 429)
  })
})

for (const invalid of [0, -1, 1.5, Number.NaN]) {
  test(`MemoryRateLimitStore rejects maxKeys ${invalid} with a RangeError`, () => {
    assert.throws(() => new MemoryRateLimitStore(invalid), RangeError)
  })
}

const FLOOD_WINDOW_MS = 1000
const VICTIM = 'victim'

test('a full store evicts the least recently used key and a new client is not refused', () => {
  const store = new MemoryRateLimitStore(2)
  store.hit('a', FLOOD_WINDOW_MS, 0)
  store.hit('b', FLOOD_WINDOW_MS, 0)
  store.hit('a', FLOOD_WINDOW_MS, 1)
  assert.equal(store.hit('c', FLOOD_WINDOW_MS, 2).count, 1)
  assert.equal(store.hit('d', FLOOD_WINDOW_MS, 3).count, 1)
  assert.equal(store.size, 2)
  assert.equal(store.hit('c', FLOOD_WINDOW_MS, 4).count, 2)
  assert.equal(store.hit('a', FLOOD_WINDOW_MS, 5).count, 1)
})

test('a key used again is not the one evicted', () => {
  const store = new MemoryRateLimitStore(2)
  store.hit(VICTIM, FLOOD_WINDOW_MS, 0)
  store.hit('b', FLOOD_WINDOW_MS, 0)
  store.hit(VICTIM, FLOOD_WINDOW_MS, 1)
  store.hit('c', FLOOD_WINDOW_MS, 2)
  assert.equal(store.hit(VICTIM, FLOOD_WINDOW_MS, 3).count, 3)
})

test('a full store evicts the least recently used key whether its window expired or not', () => {
  const store = new MemoryRateLimitStore(2)
  store.hit('a', FLOOD_WINDOW_MS, 0)
  store.hit('b', FLOOD_WINDOW_MS, 0)
  assert.equal(store.hit('c', FLOOD_WINDOW_MS, FLOOD_WINDOW_MS).count, 1)
  assert.equal(store.hit('d', FLOOD_WINDOW_MS, FLOOD_WINDOW_MS).count, 1)
  assert.equal(store.size, 2)
})

const SHARED_PREFIX_CLIENTS = ['2001:db8:0:1::1', '2001:0db8:0000:00ff:aaaa:bbbb:cccc:dddd', '2001:DB8::1:0:0:1%eth0']
const OTHER_PREFIX_CLIENT = '2001:db8:0:100::1'
const NARROW_PREFIX = 64

test('IPv6 addresses in one /56 share a limit', async () => {
  await withServer({ trustProxy: 1 }, async (h) => {
    await exhaust(h, { [FORWARDED]: SHARED_PREFIX_CLIENTS[0] ?? '' })
    for (const client of SHARED_PREFIX_CLIENTS) assert.equal((await h.get({ [FORWARDED]: client })).status, 429)
  })
})

test('addresses in different /56 prefixes are limited separately', async () => {
  await withServer({ trustProxy: 1 }, async (h) => {
    await exhaust(h, { [FORWARDED]: SHARED_PREFIX_CLIENTS[0] ?? '' })
    assert.equal((await h.get({ [FORWARDED]: OTHER_PREFIX_CLIENT })).status, 200)
  })
})

test('ipv6Prefix sets how many leading bits an IPv6 key keeps', async () => {
  await withServer({ trustProxy: 1, ipv6Prefix: NARROW_PREFIX }, async (h) => {
    await exhaust(h, { [FORWARDED]: SHARED_PREFIX_CLIENTS[0] ?? '' })
    assert.equal((await h.get({ [FORWARDED]: '2001:db8:0:1:ffff::1' })).status, 429)
    assert.equal((await h.get({ [FORWARDED]: '2001:db8:0:2::1' })).status, 200)
  })
})

test('IPv4 addresses are still keyed whole', async () => {
  await withServer({ trustProxy: 1 }, async (h) => {
    await exhaust(h, { [FORWARDED]: SPOOFED })
    assert.equal((await h.get({ [FORWARDED]: OTHER_SPOOFED })).status, 200)
  })
})

const MAPPED_CLIENT = '::ffff:203.0.113.9'
const OTHER_MAPPED_CLIENT = '::ffff:203.0.113.10'

test('IPv4-mapped IPv6 addresses of different clients are limited separately', async () => {
  await withServer({ trustProxy: 1 }, async (h) => {
    await exhaust(h, { [FORWARDED]: MAPPED_CLIENT })
    assert.equal((await h.get({ [FORWARDED]: MAPPED_CLIENT })).status, 429)
    assert.equal((await h.get({ [FORWARDED]: OTHER_MAPPED_CLIENT })).status, 200)
  })
})

test('an IPv4-mapped address and the same IPv4 address share a limit', async () => {
  await withServer({ trustProxy: 1 }, async (h) => {
    await exhaust(h, { [FORWARDED]: SPOOFED })
    assert.equal((await h.get({ [FORWARDED]: MAPPED_CLIENT })).status, 429)
  })
})

const DEFAULT_PREFIX = 56
const FIRST_BIT_PAST_PREFIX = '2001:db8:0:100::'

test('ipKey keeps the first prefix bits of an IPv6 address', () => {
  assert.equal(ipKey('2001:db8:0:ff::1', DEFAULT_PREFIX), ipKey('2001:db8:0:0::2', DEFAULT_PREFIX))
  assert.notEqual(ipKey(FIRST_BIT_PAST_PREFIX, DEFAULT_PREFIX), ipKey('2001:db8::', DEFAULT_PREFIX))
})

test('ipKey separates addresses on either side of the /57 boundary at prefix 57', () => {
  assert.equal(ipKey('2001:db8:0:7f::1', 57), ipKey('2001:db8:0:0::1', 57))
  assert.notEqual(ipKey('2001:db8:0:80::1', 57), ipKey('2001:db8:0:0::1', 57))
})

test('ipKey accepts the unspecified address and an IPv4 tail', () => {
  assert.equal(ipKey('::', DEFAULT_PREFIX), ipKey('0:0:0:0:0:0:0:0', DEFAULT_PREFIX))
  assert.equal(ipKey('2001:db8::1.2.3.4', DEFAULT_PREFIX), ipKey('2001:db8::102:304', DEFAULT_PREFIX))
})

test('ipKey keys an IPv4-mapped address by its IPv4 form and an IPv4 address as written', () => {
  assert.equal(ipKey(MAPPED_CLIENT, DEFAULT_PREFIX), SPOOFED)
  assert.equal(ipKey('::ffff:cb00:7109', DEFAULT_PREFIX), SPOOFED)
  assert.equal(ipKey(SPOOFED, DEFAULT_PREFIX), SPOOFED)
  assert.notEqual(ipKey(MAPPED_CLIENT, DEFAULT_PREFIX), ipKey(OTHER_MAPPED_CLIENT, DEFAULT_PREFIX))
})

// Options a JavaScript caller can still pass. The type forbids them, which is why they are tested.
const REFUSED_MAX: readonly unknown[] = [Number.NaN, 0, -1, 1.5, Number.POSITIVE_INFINITY, '100']
const REFUSED_WINDOW: readonly unknown[] = [Number.NaN, 0, -5, Number.POSITIVE_INFINITY, '1000']

for (const value of REFUSED_MAX) {
  test(`RateLimit rejects max ${JSON.stringify(value)}`, () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
    const options = ofWrongType<RateLimitConfig>({ max: value, windowMs: 60_000 })
    assert.throws(() => app.install(RateLimit, options), (error: unknown) => error instanceof RangeError && error.message.includes('max'))
  })
}

for (const value of REFUSED_WINDOW) {
  test(`RateLimit rejects windowMs ${JSON.stringify(value)}`, () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
    const options = ofWrongType<RateLimitConfig>({ max: 10, windowMs: value })
    assert.throws(() => app.install(RateLimit, options), (error: unknown) => error instanceof RangeError && error.message.includes('windowMs'))
  })
}

const installUnchecked = (config: unknown): void => { new Kovex().install(RateLimit, ofWrongType<RateLimitConfig>(config)) }

const REFUSED_TRUST_PROXY: readonly unknown[] = [true, 0, -1, 1.5, '1']

for (const value of REFUSED_TRUST_PROXY) {
  test(`trustProxy ${JSON.stringify(value)} is refused at install`, () => {
    const install = (): void => { installUnchecked({ max: 10, windowMs: 60_000, trustProxy: value }) }
    assert.throws(install, (error: unknown) => {
      assert.ok(error instanceof RangeError)
      assert.match(error.message, /trustProxy/)
      assert.match(error.message, /pass the number of proxies in front of the application/)
      return true
    })
  })
}

test('trustProxy false is the same as leaving it out', async () => {
  await withServer({ trustProxy: false }, async (h) => {
    await exhaust(h, { [FORWARDED]: SPOOFED })
    assert.equal((await h.get({ [FORWARDED]: OTHER_SPOOFED })).status, 429)
  })
})

test('an invalid max or windowMs is shown as written', () => {
  const install = installUnchecked
  assert.throws(() => install({ max: Number.NaN, windowMs: 1000 }), { name: 'RangeError', message: 'RateLimit: max must be a positive integer, got NaN' })
  assert.throws(() => install({ max: 5, windowMs: Number.POSITIVE_INFINITY }), { name: 'RangeError', message: 'RateLimit: windowMs must be a positive finite number, got Infinity' })
  assert.throws(() => install({ max: '5', windowMs: 1000 }), { name: 'RangeError', message: 'RateLimit: max must be a positive integer, got "5"' })
})

test('installing RateLimit without a config says a config is required', () => {
  assert.throws(() => installUnchecked(undefined), { name: 'TypeError', message: 'RateLimit: a config with max and windowMs is required' })
})

const REFUSED_IPV6_PREFIX: readonly unknown[] = [0, -1, 129, 56.5, Number.NaN, '56', null]

for (const value of REFUSED_IPV6_PREFIX) {
  test(`an invalid ipv6Prefix ${JSON.stringify(value)} fails at install`, () => {
    const install = (): void => { installUnchecked({ max: 10, windowMs: 60_000, ipv6Prefix: value }) }
    assert.throws(install, (error: unknown) => {
      assert.ok(error instanceof RangeError)
      assert.match(error.message, /ipv6Prefix/)
      return true
    })
  })
}

const WRITES: readonly HttpMethod[] = [HttpMethod.POST, HttpMethod.PATCH, HttpMethod.DELETE]
const RATE_LIMIT_HEADERS = ['ratelimit-limit', 'ratelimit-remaining', 'ratelimit-reset']

async function exhaustWith(h: Harness, method: HttpMethod, headers: Record<string, string> = {}): Promise<void> {
  for (let i = 0; i < MAX; i++) assert.equal((await h.send(method, headers)).status, 200)
}

test('with methods set, a listed method is refused after max requests', async () => {
  await withServer({ methods: WRITES }, async (h) => {
    await exhaustWith(h, HttpMethod.POST)
    assert.equal((await h.send(HttpMethod.POST)).status, 429)
  })
})

test('the listed methods share one budget per key', async () => {
  await withServer({ methods: WRITES }, async (h) => {
    for (const method of WRITES) assert.equal((await h.send(method)).status, 200)
    assert.equal((await h.send(HttpMethod.POST)).status, 429)
  })
})

test('with methods set, an unlisted method is never limited and carries no RateLimit-* header', async () => {
  await withServer({ methods: WRITES }, async (h) => {
    await exhaustWith(h, HttpMethod.POST)
    for (let i = 0; i <= MAX; i++) {
      const r = await h.get()
      assert.equal(r.status, 200)
      for (const header of RATE_LIMIT_HEADERS) assert.equal(r.headers.get(header), null)
    }
  })
})

test('without methods, a GET is still limited', async () => {
  await withServer({}, async (h) => {
    await exhaust(h)
    assert.equal((await h.get()).status, 429)
  })
})

test('methods listing GET also limits HEAD, which the GET handler answers', async () => {
  await withServer({ methods: [HttpMethod.GET] }, async (h) => {
    await exhaust(h)
    assert.equal((await h.send(HttpMethod.HEAD)).status, 429)
    assert.equal((await h.send(HttpMethod.POST)).status, 200)
  })
})

test('IPv6 addresses in one /56 share the limit of a scoped method', async () => {
  await withServer({ methods: WRITES, trustProxy: 1 }, async (h) => {
    await exhaustWith(h, HttpMethod.POST, { [FORWARDED]: SHARED_PREFIX_CLIENTS[0] ?? '' })
    for (const client of SHARED_PREFIX_CLIENTS) assert.equal((await h.send(HttpMethod.DELETE, { [FORWARDED]: client })).status, 429)
    assert.equal((await h.send(HttpMethod.POST, { [FORWARDED]: OTHER_PREFIX_CLIENT })).status, 200)
  })
})

const REFUSED_METHODS: readonly unknown[] = [['FETCH'], ['post'], [HttpMethod.POST, 1], [], HttpMethod.POST, null]

for (const value of REFUSED_METHODS) {
  test(`methods ${JSON.stringify(value)} is refused at install`, () => {
    const install = (): void => { installUnchecked({ max: 10, windowMs: 60_000, methods: value }) }
    assert.throws(install, (error: unknown) => {
      assert.ok(error instanceof RangeError)
      assert.match(error.message, /methods/)
      return true
    })
  })
}
