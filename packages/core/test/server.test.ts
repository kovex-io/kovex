import { Agent, get as httpGet } from 'node:http'
import type { Socket } from 'node:net'
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { KovexHttpServer, type ServerOptions } from '../src/server/index.ts'

let server: KovexHttpServer
let port: number

before(async () => {
  server = new KovexHttpServer({
    limits: { maxBodyBytes: 1024 },
    headersTimeoutMs: 300,
    keepAliveTimeoutMs: 400,
    handler: async (req, res) => {
      if (req.target === '/boom') throw new Error('boom')
      if (req.target === '/split') return res.send(200, { 'x-bad': 'a\r\nSet-Cookie: x=1' }, 'no')
      if (req.target === '/silent') return
      if (req.target === '/slow') await new Promise((r) => setTimeout(r, 50))
      res.send(200, { 'content-type': 'text/plain' }, `${req.method} ${req.target} ${req.body.toString()}`)
    }
  })
  port = (await server.listen(0)).port
})
after(async () => { await server.close(500) })

/** Send raw bytes, collect everything until the server closes the socket (or timeout). */
function raw(payload: string | string[], waitMs = 1500): Promise<string> {
  return new Promise((resolve) => {
    const s = net.connect(port, '127.0.0.1')
    let out = ''
    s.on('data', (d) => { out += d.toString('latin1') })
    s.on('close', () => resolve(out))
    s.on('error', () => resolve(out))
    const parts = Array.isArray(payload) ? payload : [payload]
    s.on('connect', async () => {
      for (const p of parts) { s.write(p, 'latin1'); await new Promise((r) => setTimeout(r, 20)) }
    })
    setTimeout(() => { s.destroy() }, waitMs).unref()
  })
}

test('serves a request with content-length and keeps connection alive', async () => {
  const out = await raw(['GET /a HTTP/1.1\r\nHost: x\r\n\r\n', 'GET /b HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'])
  assert.match(out, /^HTTP\/1\.1 200 OK/)
  assert.match(out, /content-length: 7\r\n/)
  assert.match(out, /GET \/a /)
  assert.match(out, /GET \/b /)
  assert.equal((out.match(/HTTP\/1\.1 200/g) ?? []).length, 2)
  assert.match(out, /connection: close/)
})

test('pipelined responses keep request order even with a slow first handler', async () => {
  const out = await raw('GET /slow HTTP/1.1\r\nHost: x\r\n\r\nGET /fast HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  assert.ok(out.indexOf('/slow') < out.indexOf('/fast'))
})

test('reads chunked and content-length bodies', async () => {
  const a = await raw('POST /c HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc')
  assert.match(a, /POST \/c abc/)
  const b = await raw('POST /d HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n2\r\nhi\r\n0\r\n\r\n')
  assert.match(b, /POST \/d hi/)
})

test('rejects oversized body with 413 and closes', async () => {
  const out = await raw('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 99999\r\n\r\n')
  assert.match(out, /^HTTP\/1\.1 413/)
})

test('smuggling attempt gets 400 and the connection is closed', async () => {
  const out = await raw('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\nGET /evil HTTP/1.1\r\nHost: x\r\n\r\n')
  assert.match(out, /^HTTP\/1\.1 400/)
  assert.doesNotMatch(out, /evil/)
})

test('handler exception -> 500 without leaking details', async () => {
  const out = await raw('GET /boom HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  assert.match(out, /^HTTP\/1\.1 500/)
  assert.doesNotMatch(out, /boom/)
})

test('response header injection is blocked', async () => {
  const out = await raw('GET /split HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  assert.match(out, /^HTTP\/1\.1 500/)
  assert.doesNotMatch(out, /Set-Cookie/i)
})

test('slowloris: incomplete headers time out with 408', async () => {
  const out = await raw('GET / HTTP/1.1\r\nHost: x\r\nX-Slow:')
  assert.match(out, /^HTTP\/1\.1 408/)
})

test('idle keep-alive connection is closed', async () => {
  const start = Date.now()
  await raw('GET / HTTP/1.1\r\nHost: x\r\n\r\n')
  assert.ok(Date.now() - start < 1400)
})

test('HEAD returns headers only, Expect: 100-continue is honoured', async () => {
  const h = await raw('HEAD /h HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  assert.match(h, /content-length: \d+/)
  assert.ok(h.endsWith('\r\n\r\n'))
  const e = await raw(['POST /e HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nExpect: 100-continue\r\nConnection: close\r\n\r\n', 'ok'])
  assert.match(e, /^HTTP\/1\.1 100 Continue\r\n\r\nHTTP\/1\.1 200/)
})

test('handler that resolves without responding gets a 500 with close; later pipelined requests are not answered', async () => {
  const out = await raw('GET /silent HTTP/1.1\r\nHost: x\r\n\r\nGET /after HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  assert.match(out, /^HTTP\/1\.1 500/)
  assert.match(out, /connection: close/)
  assert.doesNotMatch(out, /GET \/after/)
})

test('100 Continue is not sent while an earlier request is still being answered', async () => {
  const out = await raw([
    'GET /slow HTTP/1.1\r\nHost: x\r\n\r\nPOST /e HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\nExpect: 100-continue\r\nConnection: close\r\n\r\n',
    'ok'
  ])
  const cont = out.indexOf('100 Continue')
  assert.ok(cont === -1 || cont > out.indexOf('HTTP/1.1 200'), 'no interim response ahead of the first final response')
})

const VALID_MALFORMED_THEN_VALID = 'GET /a HTTP/1.1\r\nHost: x\r\n\r\nBAD REQUEST LINE\r\n\r\nGET /after HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'
const STATUS_LINE = /HTTP\/1\.1 \d{3}/g
const BAD_REQUEST_LINE = 'HTTP/1.1 400 '

test('a framing error behind a valid request is answered after it, in order', async () => {
  const out = await raw(VALID_MALFORMED_THEN_VALID)
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200', 'HTTP/1.1 400'])
})

test('the reply ahead of a framing error keeps the connection open', async () => {
  const out = await raw(VALID_MALFORMED_THEN_VALID)
  assert.doesNotMatch(out.slice(0, out.indexOf(BAD_REQUEST_LINE)), /connection: close/)
})

test('the 400 for a framing error is the closing reply', async () => {
  const out = await raw(VALID_MALFORMED_THEN_VALID)
  assert.match(out.slice(out.indexOf(BAD_REQUEST_LINE)), /connection: close/)
})

test('a request pipelined behind a framing error is not served', async () => {
  const out = await raw(VALID_MALFORMED_THEN_VALID)
  assert.doesNotMatch(out, /GET \/after/)
})

test('a framing error that arrives while a handler is running is answered after that reply', async () => {
  const out = await raw(['GET /slow HTTP/1.1\r\nHost: x\r\n\r\n', 'BAD REQUEST LINE\r\n\r\n'])
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200', 'HTTP/1.1 400'])
})

test('a connection: close request followed by a malformed request gets one reply', async () => {
  const out = await raw('GET /a HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\nBAD REQUEST LINE\r\n\r\n')
  assert.equal((out.match(/HTTP\/1\.1 /g) ?? []).length, 1)
  assert.match(out, /connection: close/)
})

test('data that arrives after a connection: close request is ignored', async () => {
  const out = await raw('GET /a HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\nGET /after HTTP/1.1\r\nHost: x\r\n\r\n')
  assert.equal((out.match(/HTTP\/1\.1 200/g) ?? []).length, 1)
  assert.doesNotMatch(out, /GET \/after/)
})

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('backpressure: a client that never reads cannot make the server buffer unbounded responses', async () => {
  let calls = 0
  const big = Buffer.alloc(1024 * 1024, 97)
  const s = new KovexHttpServer({ handler: (_r, res) => { calls++; res.send(200, {}, big) } })
  const { port } = await s.listen(0)
  const c = net.connect(port, '127.0.0.1')
  await new Promise((r) => c.on('connect', r))
  c.pause()
  c.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n'.repeat(300))
  await sleep(500)
  assert.ok(calls < 40, `handler ran ${calls} times for a client that reads nothing`)
  c.destroy()
  await s.close(200)
})

test('sockets the server has ended are destroyed even if the peer never closes its side', async () => {
  const s = new KovexHttpServer({ handler: (_r, res) => res.send(200, {}, 'ok') })
  const { port } = await s.listen(0)
  const c = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true })
  c.on('data', () => {}); c.on('error', () => {})
  await new Promise((r) => c.on('connect', r))
  c.write('garbage\r\n\r\n')
  await sleep(200)
  assert.equal(s.connections.size, 0)
  const c2 = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true })
  c2.on('data', () => {}); c2.on('error', () => {})
  await new Promise((r) => c2.on('connect', r))
  c2.write('GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  await sleep(200)
  assert.equal(s.connections.size, 0)
  const t0 = Date.now()
  await s.close(2000)
  assert.ok(Date.now() - t0 < 500)
  c.destroy(); c2.destroy()
})

test('errors thrown by the handler are reported through onError', async () => {
  const seen: unknown[] = []
  const s = new KovexHttpServer({ handler: () => { throw new Error('kaboom') }, onError: (e) => seen.push(e) })
  const { port } = await s.listen(0)
  const c = net.connect(port, '127.0.0.1')
  await new Promise((r) => c.on('connect', r))
  c.write('GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  await sleep(100)
  assert.equal(seen.length, 1)
  assert.match(String(seen[0]), /kaboom/)
  c.destroy()
  await s.close(200)
})

test('a client that stops reading is dropped after the request timeout', async () => {
  const big = Buffer.alloc(1024 * 1024, 97)
  const s = new KovexHttpServer({ requestTimeoutMs: 300, handler: (_r, res) => { res.send(200, {}, big) } })
  const { port } = await s.listen(0)
  const c = net.connect(port, '127.0.0.1')
  c.on('error', () => {})
  await new Promise((r) => c.on('connect', r))
  c.pause()
  c.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n'.repeat(20))
  await sleep(150)
  assert.equal(s.connections.size, 1)
  await sleep(500)
  assert.equal(s.connections.size, 0)
  c.destroy()
  await s.close(200)
})

const LARGE_BODY = 'x'.repeat(8 * 1024 * 1024)
const SHORT_REQUEST_TIMEOUT_MS = 100
const AFTER_DRAIN_MS = 500
const NO_TIMEOUT_MS = 0
const CLOSE_GRACE_MS = 500
const SOCKET_CLOSE_EVENT_MS = 20

test('a client that stops reading does not hold a closing connection open', async () => {
  const s = new KovexHttpServer({ requestTimeoutMs: SHORT_REQUEST_TIMEOUT_MS, handler: (_req, res) => res.send(200, {}, LARGE_BODY) })
  const { port: bound } = await s.listen(0)
  const c = net.connect(bound, '127.0.0.1')
  c.on('error', () => {})
  await new Promise((r) => c.on('connect', r))
  c.write('GET / HTTP/1.1\r\nhost: x\r\nconnection: close\r\n\r\n')
  c.pause()
  await sleep(AFTER_DRAIN_MS)
  try {
    assert.equal(s.connections.size, 0)
  } finally {
    c.destroy()
    await s.close(CLOSE_GRACE_MS)
  }
})

test('with every timeout disabled, close() still ends an idle connection', async () => {
  const s = new KovexHttpServer({
    headersTimeoutMs: NO_TIMEOUT_MS, requestTimeoutMs: NO_TIMEOUT_MS, keepAliveTimeoutMs: NO_TIMEOUT_MS,
    handler: (_req, res) => res.send(200, {}, 'ok')
  })
  const { port: bound } = await s.listen(0)
  const c = net.connect(bound, '127.0.0.1')
  c.on('error', () => {})
  await new Promise((r) => c.on('connect', r))
  const replied = new Promise((r) => c.once('data', r))
  c.write('GET / HTTP/1.1\r\nhost: x\r\n\r\n')
  await replied
  const closed = s.close(CLOSE_GRACE_MS)
  const started = Date.now()
  await closed
  await sleep(SOCKET_CLOSE_EVENT_MS)
  assert.ok(Date.now() - started < CLOSE_GRACE_MS, 'close() waited for the grace period')
  assert.equal(s.connections.size, 0)
  c.destroy()
})

const OK_STATUS = 200
const OLD_PER_SOCKET_LIMIT = 1000
const REQUESTS_ON_ONE_SOCKET = OLD_PER_SOCKET_LIMIT + 100

async function serveWith(options: Partial<ServerOptions>): Promise<Listening> {
  const server = new KovexHttpServer({ handler: (_req, res) => res.send(OK_STATUS, {}, 'ok'), ...options })
  const { port: bound } = await server.listen(0)
  return { server, port: bound }
}

function getOn(url: string, agent: Agent): Promise<{ status: number; connection: string | undefined; socket: Socket }> {
  return new Promise((resolve, reject) => {
    httpGet(url, { agent }, (res) => {
      const socket = res.socket
      res.resume()
      res.on('end', () => resolve({ status: res.statusCode ?? 0, connection: res.headers.connection, socket }))
    }).on('error', reject)
  })
}

test('the own stack keeps one connection open past the old 1000-request limit', async () => {
  const { server, port: bound } = await serveWith({})
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  try {
    const sockets = new Set<Socket>()
    const statuses = new Set<number>()
    for (let i = 0; i < REQUESTS_ON_ONE_SOCKET; i++) {
      const reply = await getOn(`http://127.0.0.1:${bound}/`, agent)
      sockets.add(reply.socket)
      statuses.add(reply.status)
    }
    assert.equal(sockets.size, 1)
    assert.deepEqual([...statuses], [OK_STATUS])
  } finally {
    agent.destroy()
    await server.close(500)
  }
})

test('maxRequestsPerSocket 1 marks the first reply Connection: close', async () => {
  const { server, port: bound } = await serveWith({ maxRequestsPerSocket: 1 })
  const agent = new Agent({ keepAlive: true, maxSockets: 1 })
  try {
    const reply = await getOn(`http://127.0.0.1:${bound}/`, agent)
    assert.equal(reply.connection, 'close')
  } finally {
    agent.destroy()
    await server.close(500)
  }
})

function rawAt(serverPort: number, payload: string, waitMs = 800): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(serverPort, '127.0.0.1')
    let out = ''
    socket.on('data', (chunk) => { out += chunk.toString('latin1') })
    socket.on('close', () => resolve(out))
    socket.on('error', () => resolve(out))
    socket.on('connect', () => socket.write(payload, 'latin1'))
    setTimeout(() => socket.destroy(), waitMs).unref()
  })
}

test('response header injection through wide characters is blocked', async () => {
  const server = new KovexHttpServer({
    handler: (req, res) => res.send(302, { location: new URL(req.target, 'http://x').searchParams.get('to') ?? '/' }, '')
  })
  const { port: bound } = await server.listen(0)
  try {
    const out = await rawAt(bound, 'GET /go?to=a%C4%8D%C4%8ASet-Cookie:%20pwned=1 HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
    assert.match(out, /^HTTP\/1\.1 500 /)
    assert.doesNotMatch(out, /^set-cookie/im)
  } finally {
    await server.close(500)
  }
})

const SLOW_BODY_MS = 400
const SHORT_TIMEOUT_MS = 200
const LONG_TIMEOUT_MS = 5000
const COLLECT_MS = 900
const ECHO_HEAD = 'POST /echo HTTP/1.1\r\nHost: x\r\nConnection: close\r\n'

interface Step { data: string; afterMs: number }

// Writes each step after its delay, then collects whatever the server sent for collectMs.
function exchange(serverPort: number, steps: readonly Step[], collectMs = COLLECT_MS): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(serverPort, '127.0.0.1')
    let out = ''
    socket.on('data', (chunk) => { out += chunk.toString('latin1') })
    socket.on('error', () => undefined)
    socket.on('connect', async () => {
      for (const step of steps) {
        await sleep(step.afterMs)
        socket.write(step.data, 'latin1')
      }
      await sleep(collectMs)
      socket.destroy()
      resolve(out)
    })
  })
}

function echoServer(timeouts: { headersTimeoutMs: number; requestTimeoutMs: number; keepAliveTimeoutMs: number }): Promise<Listening> {
  return new Promise((resolve, reject) => {
    const server = new KovexHttpServer({
      ...timeouts,
      handler: async (req, res) => res.send(200, { 'content-type': 'text/plain' }, req.body.toString())
    })
    server.listen(0).then(({ port: bound }) => resolve({ server, port: bound }), reject)
  })
}

const OUTLASTS_SHORT_TIMEOUT_MS = SHORT_TIMEOUT_MS * 2
const SLOW_THEN_MALFORMED = 'GET /slow HTTP/1.1\r\nHost: x\r\n\r\nBAD REQUEST LINE\r\n\r\n'

interface Listening { server: KovexHttpServer; port: number }
interface SlowTimeouts { headersTimeoutMs: number; requestTimeoutMs: number }
const SLOW_HEAD: SlowTimeouts = { headersTimeoutMs: SHORT_TIMEOUT_MS, requestTimeoutMs: LONG_TIMEOUT_MS }
const SLOW_BODY: SlowTimeouts = { headersTimeoutMs: LONG_TIMEOUT_MS, requestTimeoutMs: SHORT_TIMEOUT_MS }

function slowServer(timeouts: SlowTimeouts): Promise<Listening> {
  const server = new KovexHttpServer({
    ...timeouts, keepAliveTimeoutMs: LONG_TIMEOUT_MS,
    handler: async (req, res) => { await sleep(OUTLASTS_SHORT_TIMEOUT_MS); res.send(200, { 'content-type': 'text/plain' }, req.target) }
  })
  return server.listen(0).then(({ port: bound }) => ({ server, port: bound }))
}

/** What a client receives after sending `data` in one write to a server whose handler outlasts the short timeout. */
async function behindSlowHandler(timeouts: SlowTimeouts, data: string, collectMs = COLLECT_MS): Promise<string> {
  const { server, port: bound } = await slowServer(timeouts)
  try {
    return await exchange(bound, [{ data, afterMs: 0 }], collectMs)
  } finally {
    await server.close(500)
  }
}

test('a framing error behind a handler slower than headersTimeoutMs is answered with 400', async () => {
  const out = await behindSlowHandler(SLOW_HEAD, SLOW_THEN_MALFORMED)
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200', 'HTTP/1.1 400'])
})

const SLOW = 'GET /slow HTTP/1.1\r\nHost: x\r\n\r\n'
const UNFINISHED_HEAD = 'GET /x HTTP/1.1\r\nHost: x\r\n'
const UNFINISHED_BODY = 'POST /x HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\n\r\n'
const TIMED_OUT_LINE = 'HTTP/1.1 408 '
const TWO_SLOW_REPLIES_MS = OUTLASTS_SHORT_TIMEOUT_MS * 2 + COLLECT_MS

test('unfinished headers behind a handler slower than headersTimeoutMs are answered with 408', async () => {
  const out = await behindSlowHandler(SLOW_HEAD, SLOW + UNFINISHED_HEAD)
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200', 'HTTP/1.1 408'])
})

test('an unfinished body behind a handler slower than requestTimeoutMs is answered with 408', async () => {
  const out = await behindSlowHandler(SLOW_BODY, SLOW + UNFINISHED_BODY)
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200', 'HTTP/1.1 408'])
})

test('the reply ahead of a request that timed out keeps the connection open', async () => {
  const out = await behindSlowHandler(SLOW_HEAD, SLOW + UNFINISHED_HEAD)
  assert.doesNotMatch(out.slice(0, out.indexOf(TIMED_OUT_LINE)), /connection: close/)
})

test('the 408 for a request that timed out is the closing reply', async () => {
  const out = await behindSlowHandler(SLOW_HEAD, SLOW + UNFINISHED_HEAD)
  assert.match(out.slice(out.indexOf(TIMED_OUT_LINE)), /connection: close/)
})

test('a complete request queued ahead of one that timed out is answered before the 408', async () => {
  const out = await behindSlowHandler(SLOW_HEAD, SLOW + 'GET /b HTTP/1.1\r\nHost: x\r\n\r\n' + UNFINISHED_HEAD, TWO_SLOW_REPLIES_MS)
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200', 'HTTP/1.1 200', 'HTTP/1.1 408'])
})

test('an unfinished request behind a connection: close reply gets no 408', async () => {
  const out = await behindSlowHandler(SLOW_HEAD, 'GET /slow HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n' + UNFINISHED_HEAD)
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200'])
})

const BEFORE_SHORT_TIMEOUT_MS = SHORT_TIMEOUT_MS / 2

const WELL_BEFORE_GRACE_MS = LONG_TIMEOUT_MS / 2
// close() returns when the reply is written, not when the client has read it; the client reads for this long after that.
const CLIENT_FLUSH_MS = 100

/** Connects, writes `data`, collects what the server sends, and destroys the socket only after `done` settles. */
function collectUntil(serverPort: number, data: string, done: Promise<unknown>): Promise<string> {
  return new Promise((resolve) => {
    const socket = net.connect(serverPort, '127.0.0.1')
    let out = ''
    socket.on('data', (chunk) => { out += chunk.toString('latin1') })
    socket.on('error', () => undefined)
    socket.on('connect', () => socket.write(data, 'latin1'))
    void done.then(() => setTimeout(() => { socket.destroy(); resolve(out) }, CLIENT_FLUSH_MS))
  })
}

/** Sends `data` and calls close() before the short timeout and before the slow handler replies; returns what the client got and how long close() took. */
async function closedDuring(listening: Listening, data: string): Promise<{ out: string; closeMs: number }> {
  const closing = sleep(BEFORE_SHORT_TIMEOUT_MS).then(async () => {
    const started = Date.now()
    await listening.server.close(LONG_TIMEOUT_MS)
    return Date.now() - started
  })
  const out = await collectUntil(listening.port, data, closing)
  return { out, closeMs: await closing }
}

test('close() during a handler sends its reply and not the 400 queued behind it', async () => {
  const { out } = await closedDuring(await slowServer(SLOW_HEAD), SLOW_THEN_MALFORMED)
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200'])
})

test('close() returns when the reply in flight is written, with a 400 queued behind it', async () => {
  const { closeMs } = await closedDuring(await slowServer(SLOW_HEAD), SLOW_THEN_MALFORMED)
  assert.ok(closeMs < WELL_BEFORE_GRACE_MS, `close() took ${closeMs} ms`)
})

test('close() while a request is half received lets it reach its timeout and get 408', async () => {
  const { out } = await closedDuring(await slowServer(SLOW_HEAD), UNFINISHED_HEAD)
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 408'])
})

test('close() returns when a half-received request has timed out', async () => {
  const { closeMs } = await closedDuring(await slowServer(SLOW_HEAD), UNFINISHED_HEAD)
  assert.ok(closeMs < WELL_BEFORE_GRACE_MS, `close() took ${closeMs} ms`)
})

function repliesThenSettlesServer(): Promise<Listening> {
  const server = new KovexHttpServer({
    headersTimeoutMs: LONG_TIMEOUT_MS, requestTimeoutMs: LONG_TIMEOUT_MS, keepAliveTimeoutMs: LONG_TIMEOUT_MS,
    handler: async (_req, res) => {
      res.send(200, { 'content-type': 'text/plain' }, 'ok')
      await sleep(OUTLASTS_SHORT_TIMEOUT_MS)
    }
  })
  return server.listen(0).then(({ port: bound }) => ({ server, port: bound }))
}

const KEEP_ALIVE_GET = 'GET /x HTTP/1.1\r\nHost: x\r\n\r\n'
const REST_OF_HEAD_AFTER_MS = OUTLASTS_SHORT_TIMEOUT_MS + BEFORE_SHORT_TIMEOUT_MS
const CONNECTION_CLOSE = /connection: close/gi

test('close() ends a connection whose handler settles after its reply was sent', async () => {
  const { closeMs } = await closedDuring(await repliesThenSettlesServer(), KEEP_ALIVE_GET)
  assert.ok(closeMs < WELL_BEFORE_GRACE_MS, `close() took ${closeMs} ms`)
})

const LATE_READ_MS = 300

test('a reply still being written when close() ends the connection arrives whole, to a client that reads late', async () => {
  const server = new KovexHttpServer({ requestTimeoutMs: LONG_TIMEOUT_MS, handler: (_req, res) => res.send(200, {}, LARGE_BODY) })
  const { port: bound } = await server.listen(0)
  const closing = sleep(BEFORE_SHORT_TIMEOUT_MS).then(() => server.close(LONG_TIMEOUT_MS))
  const received = await new Promise<string>((resolve) => {
    const socket = net.connect(bound, '127.0.0.1')
    let out = ''
    socket.pause()
    socket.on('data', (chunk) => { out += chunk.toString('latin1') })
    socket.on('error', () => undefined)
    socket.on('close', () => resolve(out))
    socket.on('connect', () => socket.write(KEEP_ALIVE_GET, 'latin1'))
    setTimeout(() => socket.resume(), LATE_READ_MS)
  })
  await closing
  assert.ok(received.endsWith(LARGE_BODY), `${received.length} bytes received`)
})

test('a request half received when close() is called is answered once the client completes it', async () => {
  const { server, port: bound } = await repliesThenSettlesServer()
  const closing = sleep(BEFORE_SHORT_TIMEOUT_MS).then(() => server.close(LONG_TIMEOUT_MS))
  const out = await exchange(bound, [
    { data: KEEP_ALIVE_GET + UNFINISHED_HEAD, afterMs: 0 },
    { data: '\r\n', afterMs: REST_OF_HEAD_AFTER_MS }
  ], TWO_SLOW_REPLIES_MS)
  await closing
  assert.deepEqual(out.match(STATUS_LINE), ['HTTP/1.1 200', 'HTTP/1.1 200'])
  assert.equal(out.match(CONNECTION_CLOSE)?.length, 1)
})

test('a body slower than headersTimeoutMs is served', async () => {
  const { server, port: bound } = await echoServer({ headersTimeoutMs: SHORT_TIMEOUT_MS, requestTimeoutMs: LONG_TIMEOUT_MS, keepAliveTimeoutMs: LONG_TIMEOUT_MS })
  try {
    const out = await exchange(bound, [{ data: ECHO_HEAD + 'Content-Length: 3\r\n\r\n', afterMs: 0 }, { data: 'abc', afterMs: SLOW_BODY_MS }])
    assert.match(out, /^HTTP\/1\.1 200 /)
  } finally {
    await server.close(500)
  }
})

test('a gap in the body longer than keepAliveTimeoutMs is served', async () => {
  const { server, port: bound } = await echoServer({ headersTimeoutMs: LONG_TIMEOUT_MS, requestTimeoutMs: LONG_TIMEOUT_MS, keepAliveTimeoutMs: SHORT_TIMEOUT_MS })
  try {
    const out = await exchange(bound, [{ data: ECHO_HEAD + 'Content-Length: 6\r\n\r\nabc', afterMs: 0 }, { data: 'def', afterMs: SLOW_BODY_MS }])
    assert.match(out, /^HTTP\/1\.1 200 /)
    assert.match(out, /abcdef$/)
  } finally {
    await server.close(500)
  }
})

test('a body that never completes gets 408 at requestTimeoutMs', async () => {
  const { server, port: bound } = await echoServer({ headersTimeoutMs: 100, requestTimeoutMs: 300, keepAliveTimeoutMs: LONG_TIMEOUT_MS })
  const started = Date.now()
  try {
    const out = await rawAt(bound, 'POST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 6\r\n\r\nabc', 1500)
    const elapsed = Date.now() - started
    assert.match(out, /^HTTP\/1\.1 408 /)
    assert.ok(elapsed >= 250 && elapsed < 1000, `408 after ${elapsed} ms`)
  } finally {
    await server.close(500)
  }
})

test('a pipelined second request with an unfinished body gets 408', async () => {
  const { server, port: bound } = await echoServer({ headersTimeoutMs: LONG_TIMEOUT_MS, requestTimeoutMs: 300, keepAliveTimeoutMs: LONG_TIMEOUT_MS })
  try {
    const out = await rawAt(bound, 'GET / HTTP/1.1\r\nHost: x\r\n\r\nPOST /echo HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\n\r\n', 1500)
    const ok = out.indexOf('HTTP/1.1 200 ')
    const timedOut = out.indexOf('HTTP/1.1 408 ')
    assert.ok(ok >= 0 && timedOut > ok, `200 at ${ok}, 408 at ${timedOut}`)
  } finally {
    await server.close(500)
  }
})

async function fallbackExchange(headers: Record<string, string>, onError: (err: unknown) => void): Promise<string> {
  const fallbackServer = new KovexHttpServer({ handler: (_req, res) => { res.send(200, headers, 'x') }, onError })
  const address = await fallbackServer.listen(0)
  try {
    return await rawAt(address.port, GET_AND_CLOSE)
  } finally {
    await fallbackServer.close(500)
  }
}

const GET_AND_CLOSE = 'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'
const UNSENDABLE = { 'x-bad': 'a\nb' }
const THROWING_SINK = (): void => { throw new Error('sink') }

test('the fallback 500 carries the request id of the reply it replaces', async () => {
  const out = await fallbackExchange({ ...UNSENDABLE, 'x-request-id': 'req-1' }, () => {})
  assert.match(out, /^HTTP\/1\.1 500 /)
  assert.match(out, /\r\nx-request-id: req-1\r\n/i)
  assert.doesNotMatch(out, /x-bad/)
})

test('an unsendable request id is left off the fallback 500', async () => {
  const out = await fallbackExchange({ ...UNSENDABLE, 'x-request-id': 'c\nd' }, () => {})
  assert.match(out, /^HTTP\/1\.1 500 /)
  assert.doesNotMatch(out, /x-request-id/i)
})

test('a throwing error sink does not stop the fallback 500', async () => {
  const out = await fallbackExchange(UNSENDABLE, THROWING_SINK)
  assert.match(out, /^HTTP\/1\.1 500 /)
})

test('the cause of an unsendable reply reaches onError', async () => {
  const seen: unknown[] = []
  await fallbackExchange(UNSENDABLE, (err) => { seen.push(err) })
  assert.equal(seen.length, 1)
  assert.ok(seen[0] instanceof Error)
})

async function failingHandlerExchange(onError: (err: unknown) => void): Promise<string> {
  const failingServer = new KovexHttpServer({ handler: () => { throw new Error('handler') }, onError })
  const address = await failingServer.listen(0)
  try {
    return await rawAt(address.port, GET_AND_CLOSE)
  } finally {
    await failingServer.close(500)
  }
}

test('a throwing error sink does not stop the 500 for a handler that throws', async () => {
  const out = await failingHandlerExchange(THROWING_SINK)
  assert.match(out, /^HTTP\/1\.1 500 /)
})
