import net from 'node:net'
import { Agent, createServer, get as httpGet, IncomingMessage } from 'node:http'
import { subscribe, unsubscribe } from 'node:diagnostics_channel'
import type { Socket } from 'node:net'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { NodeHttpTransport } from '../src/http/node-transport.ts'
import { connectionCheckIntervalMs, RefusalDefaults } from '../src/http/defaults.ts'
import type { RawHandler } from '../src/http/transport.ts'
import { answerOk, bodyStorageFailureContract, requestWithFields, transportContract } from './helpers/transport-contract.ts'
import { errorsBuiltWhile } from './helpers/request-cost.ts'
import { Bytes } from '../src/support/text/units.ts'

transportContract('NodeHttpTransport', (handler, bodyLimitFor) => new NodeHttpTransport(handler, { bodyLimitFor }))
bodyStorageFailureContract('NodeHttpTransport', (handler, onError) => new NodeHttpTransport(handler, { onError }))

async function withTransport(handler: RawHandler, use: (base: string) => Promise<void>): Promise<void> {
  const transport = new NodeHttpTransport(handler)
  const address = await transport.listen(0, '127.0.0.1')
  try {
    await use(`http://127.0.0.1:${address.port}`)
  } finally {
    await transport.close()
  }
}

test('the handler gets method, target, headers and body; its response reaches the client', async () => {
  let seen: { method: string; target: string; body: string; host: string | undefined } | undefined
  const handler: RawHandler = (req, res) => {
    seen = { method: req.method, target: req.target, body: req.body.toString('utf8'), host: req.headers['host'] }
    res.send(200, { 'content-type': 'application/json' }, JSON.stringify({ ok: true }))
  }
  await withTransport(handler, async (base) => {
    const response = await fetch(`${base}/a/b?x=1`, { method: 'POST', body: 'hello' })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('content-type'), 'application/json')
    assert.deepEqual(await response.json(), { ok: true })
    assert.deepEqual(seen, { method: 'POST', target: '/a/b?x=1', body: 'hello', host: new URL(base).host })
  })
})

test('a request that cannot be read into a RawRequest is reported and answered 500', async () => {
  const errors: unknown[] = []
  const unreadable = (message: unknown): void => {
    if (typeof message === 'object' && message !== null && 'request' in message && message.request instanceof IncomingMessage) {
      Object.defineProperty(message.request, 'url', { get: () => { throw new Error('unreadable') } })
    }
  }
  const transport = new NodeHttpTransport(() => undefined, { onError: (err) => errors.push(err) })
  const address = await transport.listen(0, '127.0.0.1')
  subscribe(REQUEST_START_CHANNEL, unreadable)
  try {
    const { out } = await wireExchange(address.port, [{ data: 'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n', afterMs: 0 }])
    assert.match(out, /^HTTP\/1\.1 500 /)
    assert.equal(errors.length, 1)
  } finally {
    unsubscribe(REQUEST_START_CHANNEL, unreadable)
    await transport.close()
  }
})

test('a handler that throws gets a 500 from the transport', async () => {
  const handler: RawHandler = () => { throw new Error('boom') }
  await withTransport(handler, async (base) => {
    const response = await fetch(`${base}/x`)
    assert.equal(response.status, 500)
  })
})

test('send is first-wins: the second call writes nothing and returns 0', async () => {
  const returned: number[] = []
  const handler: RawHandler = (_req, res) => {
    returned.push(res.send(201, {}, 'first'))
    returned.push(res.send(200, {}, 'second'))
  }
  await withTransport(handler, async (base) => {
    const response = await fetch(`${base}/x`)
    assert.equal(response.status, 201)
    assert.equal(await response.text(), 'first')
  })
  assert.deepEqual(returned, [201, 0])
})

test('a response with a body states its length, so it is not sent chunked', async () => {
  const handler: RawHandler = (_req, res) => { res.send(200, { 'content-type': 'text/plain' }, 'hello') }
  await withTransport(handler, async (base) => {
    const response = await fetch(`${base}/x`)
    assert.equal(response.headers.get('content-length'), '5')
    assert.equal(response.headers.get('transfer-encoding'), null)
  })
})

const OLD_PER_SOCKET_LIMIT = 1000
const REQUESTS_ON_ONE_SOCKET = OLD_PER_SOCKET_LIMIT + 100
const OK_STATUS = 200

interface SocketReply {
  status: number
  connection: string | undefined
  socket: Socket
}

function getOn(url: string, agent: Agent): Promise<SocketReply> {
  return new Promise((resolve, reject) => {
    httpGet(url, { agent }, (res) => {
      const socket = res.socket
      res.resume()
      res.on('end', () => resolve({ status: res.statusCode ?? 0, connection: res.headers.connection, socket }))
    }).on('error', reject)
  })
}

test('the default keeps one connection open past the old 1000-request limit', async () => {
  const handler: RawHandler = (_req, res) => res.send(OK_STATUS, {}, 'ok')
  await withTransport(handler, async (base) => {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 })
    const sockets = new Set<Socket>()
    const statuses: number[] = []
    for (let i = 0; i < REQUESTS_ON_ONE_SOCKET; i++) {
      const reply = await getOn(`${base}/`, agent)
      sockets.add(reply.socket)
      statuses.push(reply.status)
    }
    agent.destroy()
    assert.equal(sockets.size, 1)
    assert.deepEqual([...new Set(statuses)], [OK_STATUS])
  })
})

test('maxRequestsPerSocket 1 marks the first reply Connection: close', async () => {
  const handler: RawHandler = (_req, res) => res.send(OK_STATUS, {}, 'ok')
  const transport = new NodeHttpTransport(handler, { maxRequestsPerSocket: 1 })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const agent = new Agent({ keepAlive: true, maxSockets: 1 })
    const reply = await getOn(`http://127.0.0.1:${address.port}/`, agent)
    agent.destroy()
    assert.equal(reply.connection, 'close')
  } finally {
    await transport.close()
  }
})

const SMALL_BODY_LIMIT = 4
const LARGE_BODY_LIMIT = 1000
const CLOSE_WITHIN_MS = 1000
const WIRE_COLLECT_MS = 700

// Sends each step after its delay; resolves with what the server sent, and whether it closed the socket first.
function wireExchange(port: number, steps: readonly { data: string; afterMs: number }[], collectMs = WIRE_COLLECT_MS): Promise<{ out: string; closedAfterMs: number | undefined }> {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1')
    const started = Date.now()
    let out = ''
    let closedAfterMs: number | undefined
    socket.on('data', (chunk) => { out += chunk.toString('latin1') })
    socket.on('close', () => { closedAfterMs ??= Date.now() - started })
    socket.on('error', () => undefined)
    socket.on('connect', async () => {
      for (const step of steps) {
        await new Promise((r) => setTimeout(r, step.afterMs))
        socket.write(step.data, 'latin1')
      }
      await new Promise((r) => setTimeout(r, collectMs))
      socket.destroy()
      resolve({ out, closedAfterMs })
    })
  })
}

test('unsendable headers give a complete 500 and report the cause', async () => {
  const errors: unknown[] = []
  const handler: RawHandler = (_req, res) => res.send(302, { location: 'a\nb' }, '')
  const transport = new NodeHttpTransport(handler, { onError: (err) => errors.push(err) })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const { out } = await wireExchange(address.port, [{ data: 'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n', afterMs: 0 }])
    assert.match(out, /^HTTP\/1\.1 500 Internal Server Error\r\n/)
    assert.match(out, /\r\ncontent-length: \d+\r\n/i)
    assert.doesNotMatch(out, /transfer-encoding/i)
    assert.equal(errors.length, 1)
    assert.ok(errors[0] instanceof Error)
  } finally {
    await transport.close()
  }
})

test('Expect: 100-continue with an oversize Content-Length gets 413 and no 100', async () => {
  const transport = new NodeHttpTransport((_req, res) => res.send(200, {}, 'ok'), { maxBodyBytes: SMALL_BODY_LIMIT })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const { out } = await wireExchange(address.port, [{ data: 'POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\nExpect: 100-continue\r\n\r\n', afterMs: 0 }])
    assert.match(out, /^HTTP\/1\.1 413 /)
    assert.doesNotMatch(out, /100 Continue/)
    assert.match(out, /connection: close/i)
  } finally {
    await transport.close()
  }
})

test('Expect: 100-continue with a declared length over the route limit gets 413 and no 100', async () => {
  const transport = new NodeHttpTransport((_req, res) => res.send(200, {}, 'ok'), { maxBodyBytes: LARGE_BODY_LIMIT, bodyLimitFor: () => SMALL_BODY_LIMIT })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const { out } = await wireExchange(address.port, [{ data: 'POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\nExpect: 100-continue\r\n\r\n', afterMs: 0 }])
    assert.match(out, /^HTTP\/1\.1 413 /)
    assert.doesNotMatch(out, /100 Continue/)
  } finally {
    await transport.close()
  }
})

test('an oversize body gets 413, connection: close, and the rest is not read', async () => {
  const transport = new NodeHttpTransport((_req, res) => res.send(200, {}, 'ok'), { maxBodyBytes: SMALL_BODY_LIMIT })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const { out, closedAfterMs } = await wireExchange(address.port, [{ data: 'POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 1000000\r\n\r\nabcdefgh', afterMs: 0 }])
    assert.match(out, /^HTTP\/1\.1 413 /)
    assert.match(out, /connection: close/i)
    assert.ok(closedAfterMs !== undefined && closedAfterMs < CLOSE_WITHIN_MS, `closed after ${closedAfterMs} ms`)
  } finally {
    await transport.close()
  }
})

test('a body within the limit after Expect: 100-continue is served', async () => {
  const transport = new NodeHttpTransport((req, res) => res.send(200, {}, req.body.toString()), { maxBodyBytes: SMALL_BODY_LIMIT })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const { out } = await wireExchange(address.port, [
      { data: 'POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\nExpect: 100-continue\r\nConnection: close\r\n\r\n', afterMs: 0 },
      { data: 'abc', afterMs: WIRE_COLLECT_MS / 2 }
    ])
    assert.match(out, /^HTTP\/1\.1 100 Continue\r\n\r\nHTTP\/1\.1 200 /)
  } finally {
    await transport.close()
  }
})

test('an aborted request body is not answered 413', async () => {
  let handled = 0
  const transport = new NodeHttpTransport(() => { handled += 1 }, {})
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const socket = net.connect(address.port, '127.0.0.1')
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()))
    let received = ''
    socket.on('data', (chunk: Buffer) => { received += chunk.toString('latin1') })
    socket.write('POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 10\r\n\r\nab')
    await new Promise((r) => setTimeout(r, 100))
    socket.end()
    await new Promise((r) => setTimeout(r, 300))
    socket.destroy()
    assert.equal(handled, 0)
    assert.doesNotMatch(received, / 413 /)
  } finally {
    await transport.close()
  }
})

const NET_SERVER_SOCKET_CHANNEL = 'net.server.socket'
const BLOCK_AFTER_REFUSAL_BYTES = 64 * Bytes.KiB
const BYTES_AFTER_REFUSAL = 2 * BLOCK_AFTER_REFUSAL_BYTES
const PAUSE_BETWEEN_BLOCKS_MS = 100
const OVERSIZE_HEAD = 'POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 1000000\r\n\r\n'

interface RefusedSocketExchange {
  reply: string
  clientError: string | undefined
  serverBytesRead: number
  serverClosedAfterClientEndMs: number | undefined
}

function writeAndWait(socket: Socket, bytes: number): Promise<void> {
  return new Promise((resolve) => { socket.write(Buffer.alloc(bytes), () => resolve()) })
}

// After the server's FIN the client sends two blocks, a pause apart, so a reset from a server that already closed reaches the second write.
async function sendPastTheFin(socket: Socket, markEnded: () => void): Promise<void> {
  await writeAndWait(socket, BLOCK_AFTER_REFUSAL_BYTES)
  await new Promise((r) => setTimeout(r, PAUSE_BETWEEN_BLOCKS_MS))
  await writeAndWait(socket, BLOCK_AFTER_REFUSAL_BYTES)
  markEnded()
  socket.end()
}

function serverSocketOf(message: unknown): Socket | undefined {
  if (typeof message !== 'object' || message === null || !('socket' in message)) return undefined
  return message.socket instanceof net.Socket ? message.socket : undefined
}

function refusedSocketExchange(port: number): Promise<RefusedSocketExchange> {
  let serverSocket: Socket | undefined
  let clientEndedAt: number | undefined
  let serverClosedAt: number | undefined
  const onSocket = (message: unknown): void => {
    serverSocket = serverSocketOf(message)
    serverSocket?.once('close', () => { serverClosedAt = Date.now() })
  }
  subscribe(NET_SERVER_SOCKET_CHANNEL, onSocket)
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1', allowHalfOpen: true }, () => { socket.write(OVERSIZE_HEAD) })
    let reply = ''
    let clientError: string | undefined
    socket.setEncoding('latin1')
    socket.on('data', (chunk: string) => { reply += chunk })
    socket.on('error', (error: NodeJS.ErrnoException) => { clientError ??= error.code })
    socket.once('end', () => { void sendPastTheFin(socket, () => { clientEndedAt = Date.now() }) })
    socket.on('close', () => {
      setTimeout(() => {
        unsubscribe(NET_SERVER_SOCKET_CHANNEL, onSocket)
        const closedAfter = serverClosedAt === undefined || clientEndedAt === undefined ? undefined : serverClosedAt - clientEndedAt
        resolve({ reply, clientError, serverBytesRead: serverSocket?.bytesRead ?? 0, serverClosedAfterClientEndMs: closedAfter })
      }, PAUSE_BETWEEN_BLOCKS_MS)
    })
  })
}

test('a refused socket is half-closed after its 413, reads what the client still sends, and closes when the client ends', async () => {
  const transport = new NodeHttpTransport((_req, res) => res.send(OK_STATUS, {}, 'ok'), { maxBodyBytes: SMALL_BODY_LIMIT })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const exchange = await refusedSocketExchange(address.port)
    assert.match(exchange.reply, /^HTTP\/1\.1 413 /)
    assert.match(exchange.reply, /\r\nconnection: close\r\n/i)
    assert.equal(exchange.clientError, undefined, 'the server reset the connection instead of reading the rest of the body')
    assert.equal(exchange.serverBytesRead, OVERSIZE_HEAD.length + BYTES_AFTER_REFUSAL)
    const closedAfter = exchange.serverClosedAfterClientEndMs
    assert.ok(closedAfter !== undefined && closedAfter < RefusalDefaults.discardWindowMs, `the server socket closed ${String(closedAfter)} ms after the client ended`)
  } finally {
    await transport.close()
  }
})

const POST_AND_CLOSE = 'POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\nConnection: close\r\n\r\nabc'
const ANSWERED_REQUESTS = [{ name: 'GET', data: 'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n' }, { name: 'POST with a body', data: POST_AND_CLOSE }]
const REQUEST_EVENTS = ['data', 'end', 'error', 'close'] as const
const REQUEST_START_CHANNEL = 'http.server.request.start'

async function answerOver(data: string): Promise<void> {
  const transport = new NodeHttpTransport((_req, res) => res.send(200, {}, 'ok'))
  const address = await transport.listen(0, '127.0.0.1')
  try {
    await wireExchange(address.port, [{ data, afterMs: 0 }])
  } finally {
    await transport.close()
  }
}

async function answerByBareNode(data: string): Promise<void> {
  const server = createServer((_req, res) => { res.end('ok') })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  try {
    assert.ok(typeof address === 'object' && address !== null)
    await wireExchange(address.port, [{ data, afterMs: 0 }])
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

// node:http adds listeners of its own while it serves, so the baseline is a bare node:http server answering the same request.
async function listenersLeftAfter(answer: (data: string) => Promise<void>, data: string): Promise<number[]> {
  let seen: IncomingMessage | undefined
  const onStart = (message: unknown): void => {
    if (typeof message === 'object' && message !== null && 'request' in message && message.request instanceof IncomingMessage) seen = message.request
  }
  subscribe(REQUEST_START_CHANNEL, onStart)
  try {
    await answer(data)
  } finally {
    unsubscribe(REQUEST_START_CHANNEL, onStart)
  }
  assert.ok(seen !== undefined, 'node:http published no request')
  const req = seen
  return REQUEST_EVENTS.map((event) => req.listenerCount(event))
}

for (const request of ANSWERED_REQUESTS) {
  test(`a ${request.name} keeps no more listeners than node:http alone leaves once answered`, async () => {
    const left = await listenersLeftAfter(answerOver, request.data)
    const byNode = await listenersLeftAfter(answerByBareNode, request.data)
    assert.ok(left.every((count, i) => count <= (byNode[i] ?? 0)), `${REQUEST_EVENTS.join(', ')}: ${left.join(', ')} against node's ${byNode.join(', ')}`)
  })

  test(`answering a ${request.name} builds no Error`, async () => {
    assert.equal(await errorsBuiltWhile(() => answerOver(request.data)), 0)
  })
}

const DESTROY_SOON_CHANGED = 'Node changed socket.destroySoon, which NodeHttpTransport replaces to keep a refused socket open: the refusal path needs a new design'

test('socket.destroySoon is a method that takes no arguments', () => {
  assert.equal(typeof net.Socket.prototype.destroySoon, 'function', DESTROY_SOON_CHANGED)
  assert.equal(net.Socket.prototype.destroySoon.length, 0, DESTROY_SOON_CHANGED)
})

test('node:http closes the socket of a Connection: close reply through socket.destroySoon', async () => {
  let calls = 0
  const countCalls = (message: unknown): void => {
    const socket = serverSocketOf(message)
    if (socket === undefined) return
    const destroySoon = socket.destroySoon
    socket.destroySoon = (): void => { calls += 1; destroySoon.call(socket) }
  }
  subscribe(NET_SERVER_SOCKET_CHANNEL, countCalls)
  try {
    await answerByBareNode(POST_AND_CLOSE)
  } finally {
    unsubscribe(NET_SERVER_SOCKET_CHANNEL, countCalls)
  }
  assert.equal(calls, 1, DESTROY_SOON_CHANGED)
})

async function fallbackExchange(headers: Record<string, string>, onError: (err: unknown) => void): Promise<string> {
  const transport = new NodeHttpTransport((_req, res) => res.send(200, headers, 'x'), { onError })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    return (await wireExchange(address.port, [{ data: GET_AND_CLOSE, afterMs: 0 }])).out
  } finally {
    await transport.close()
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

test('the fallback 500 while draining carries none of the failed reply\'s headers', async () => {
  let release = (): void => {}
  const pending = new Promise<void>((resolve) => { release = resolve })
  const headers = { 'content-encoding': 'gzip', 'set-cookie': 'session=abc', ...UNSENDABLE }
  const transport = new NodeHttpTransport(async (_req, res) => { await pending; res.send(200, headers, 'x') }, { onError: () => {} })
  const address = await transport.listen(0, '127.0.0.1')
  const exchange = wireExchange(address.port, [{ data: 'GET / HTTP/1.1\r\nHost: x\r\n\r\n', afterMs: 0 }])
  await new Promise((r) => setTimeout(r, DRAIN_START_MS))
  const closed = transport.close()
  release()
  const { out } = await exchange
  await closed
  assert.match(out, /^HTTP\/1\.1 500 /)
  assert.match(out, /\r\nconnection: close\r\n/i)
  assert.doesNotMatch(out, /content-encoding/i)
  assert.doesNotMatch(out, /set-cookie/i)
})

const DRAIN_START_MS = 50

async function failingHandlerExchange(onError: (err: unknown) => void): Promise<string> {
  const transport = new NodeHttpTransport(() => { throw new Error('handler') }, { onError })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    return (await wireExchange(address.port, [{ data: GET_AND_CLOSE, afterMs: 0 }])).out
  } finally {
    await transport.close()
  }
}

test('a throwing error sink does not stop the 500 for a handler that throws', async () => {
  const out = await failingHandlerExchange(THROWING_SINK)
  assert.match(out, /^HTTP\/1\.1 500 /)
})

const SHORT_HEADERS_TIMEOUT_MS = 300
const SILENT_CLOSE_WITHIN_MS = 2000

// Resolves with how long the server took to close a connection that sent `sent` and then nothing, or undefined when it was still open at the bound.
async function closedAfterMs(sent: string): Promise<number | undefined> {
  const transport = new NodeHttpTransport((_req, res) => { res.send(OK_STATUS, {}, 'ok') }, { headersTimeoutMs: SHORT_HEADERS_TIMEOUT_MS })
  const { port } = await transport.listen(0)
  try {
    return await new Promise<number | undefined>((resolve, reject) => {
      const startedAt = Date.now()
      const socket = net.connect(port, '127.0.0.1', () => { if (sent !== '') socket.write(sent) })
      const giveUp = setTimeout(() => { socket.destroy(); resolve(undefined) }, SILENT_CLOSE_WITHIN_MS)
      socket.on('data', () => undefined)
      socket.on('error', reject)
      socket.on('close', () => { clearTimeout(giveUp); resolve(Date.now() - startedAt) })
    })
  } finally {
    await transport.close(0)
  }
}

test('a silent connection is closed near headersTimeoutMs, not on a 30 s grid', async () => {
  const elapsed = await closedAfterMs('')
  assert.ok(elapsed !== undefined, `still open after ${SILENT_CLOSE_WITHIN_MS} ms`)
  assert.ok(elapsed >= SHORT_HEADERS_TIMEOUT_MS, `closed after ${elapsed} ms, before the timeout`)
})

test('a partial head is closed near headersTimeoutMs', async () => {
  const elapsed = await closedAfterMs('GET / HTTP/1.1\r\n')
  assert.ok(elapsed !== undefined, `still open after ${SILENT_CLOSE_WITHIN_MS} ms`)
})

test('the connection check runs at half the shorter enabled timeout, and no more often than every 100 ms', () => {
  assert.equal(connectionCheckIntervalMs(10_000, 30_000), 5000)
  assert.equal(connectionCheckIntervalMs(30_000, 4001), 2000)
  assert.equal(connectionCheckIntervalMs(0, 30_000), 15_000)
  assert.equal(connectionCheckIntervalMs(50, 30_000), 100)
  assert.equal(connectionCheckIntervalMs(0, 0), undefined)
})

test('a repeated request header reaches the handler joined by a comma and a space', async () => {
  let tag: string | undefined
  const handler: RawHandler = (req, res) => { tag = req.headers['x-tag']; res.send(200, {}, '') }
  await withTransport(handler, async (base) => {
    await new Promise<void>((resolve, reject) => {
      httpGet(`${base}/`, { headers: { 'x-tag': ['a', 'b'] } }, (res) => { res.resume(); res.on('end', resolve) }).on('error', reject)
    })
    assert.equal(tag, 'a, b')
  })
})

test('a __proto__ request header leaves Object.prototype unchanged, and the headers keep a null prototype', async () => {
  let nullPrototype = false
  const handler: RawHandler = (req, res) => { nullPrototype = Object.getPrototypeOf(req.headers) === null; res.send(200, {}, '') }
  const before = Object.getOwnPropertyNames(Object.prototype)
  const transport = new NodeHttpTransport(handler)
  const address = await transport.listen(0, '127.0.0.1')
  try {
    await wireExchange(address.port, [{ data: 'GET / HTTP/1.1\r\nHost: x\r\n__proto__: polluted\r\nConnection: close\r\n\r\n', afterMs: 0 }])
    assert.equal(nullPrototype, true)
    assert.deepEqual(Object.getOwnPropertyNames(Object.prototype), before)
    assert.equal(Object.getPrototypeOf({}), Object.prototype)
  } finally {
    await transport.close()
  }
})

test('an enumerable key on Object.prototype does not become a request header', async () => {
  const key = 'x-polluted'
  let seen: string | undefined = 'unset'
  const handler: RawHandler = (req, res) => { seen = req.headers[key]; res.send(200, {}, '') }
  const transport = new NodeHttpTransport(handler)
  const address = await transport.listen(0, '127.0.0.1')
  Object.defineProperty(Object.prototype, key, { value: 'inherited', enumerable: true, configurable: true })
  try {
    await wireExchange(address.port, [{ data: 'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n', afterMs: 0 }], 100)
    assert.equal(seen, undefined)
  } finally {
    Reflect.deleteProperty(Object.prototype, key)
    await transport.close()
  }
})

test('a reply header given as a list is written as one line per value, and the real length replaces a claimed one', async () => {
  const handler: RawHandler = (_req, res) => res.send(200, { 'set-cookie': ['a=1', 'b=2'], 'content-length': '999' }, 'hello')
  const transport = new NodeHttpTransport(handler)
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const { out } = await wireExchange(address.port, [{ data: 'GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n', afterMs: 0 }])
    assert.deepEqual(out.match(/^set-cookie: .*$/gim), ['set-cookie: a=1', 'set-cookie: b=2'])
    assert.deepEqual(out.match(/^content-length: .*$/gim), ['content-length: 5'])
  } finally {
    await transport.close()
  }
})

async function bufferedReply(method: string, replyHeaders: Record<string, string>, status = 200): Promise<string> {
  const transport = new NodeHttpTransport((_req, res) => res.send(status, replyHeaders, 'hello'))
  const address = await transport.listen(0, '127.0.0.1')
  try {
    return (await wireExchange(address.port, [{ data: `${method} / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`, afterMs: 0 }])).out
  } finally {
    await transport.close()
  }
}

test('a handler Content-Length in another case is replaced, so the reply carries one length', async () => {
  const out = await bufferedReply('GET', { 'Content-Length': '999' })
  assert.deepEqual(out.match(/^content-length: .*$/gim), ['content-length: 5'])
})

test('a handler Transfer-Encoding on a buffered reply is dropped, and one content-length is stated', async () => {
  const out = await bufferedReply('GET', { 'Transfer-Encoding': 'chunked' })
  assert.doesNotMatch(out, /^transfer-encoding:/im)
  assert.deepEqual(out.match(/^content-length: .*$/gim), ['content-length: 5'])
})

test('a HEAD reply states the length its GET would have had, without a handler Transfer-Encoding', async () => {
  const out = await bufferedReply('HEAD', { 'transfer-encoding': 'chunked' })
  assert.doesNotMatch(out, /^transfer-encoding:/im)
  assert.deepEqual(out.match(/^content-length: .*$/gim), ['content-length: 5'])
})

test('a 204 reply with a handler Transfer-Encoding has no transfer-encoding line', async () => {
  const out = await bufferedReply('GET', { 'Transfer-Encoding': 'chunked', 'x-kept': 'yes' }, 204)
  assert.doesNotMatch(out, /^transfer-encoding:/im)
  assert.match(out, /^x-kept: yes$/im)
})

test('a numeric reply header value is written', async () => {
  const handler: RawHandler = (_req, res) => res.send(200, { 'x-count': 7 }, '')
  await withTransport(handler, async (base) => {
    assert.equal((await fetch(`${base}/`)).headers.get('x-count'), '7')
  })
})

async function drainedExchange(replyHeaders: Record<string, string>): Promise<string> {
  const transport = new NodeHttpTransport((_req, res) => { void transport.close(); res.send(200, replyHeaders, 'hello') })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    return (await wireExchange(address.port, [{ data: 'GET / HTTP/1.1\r\nHost: x\r\n\r\n', afterMs: 0 }])).out
  } finally {
    await transport.close()
  }
}

test('a drained server still sends its Connection: close with the reply headers', async () => {
  const out = await drainedExchange({ 'x-a': 'b' })
  assert.match(out, /^connection: close$/im)
  assert.match(out, /^x-a: b$/im)
})

test('a drained server refuses an empty reply header name with a 500', async () => {
  const out = await drainedExchange({ '': 'a=1' })
  assert.match(out, /^HTTP\/1\.1 500 /)
})

test('a drained server replies with one content-length even when the handler claims one in another case', async () => {
  const out = await drainedExchange({ 'Content-Length': '999' })
  assert.deepEqual(out.match(/^content-length: .*$/gim), ['content-length: 5'])
})

async function keepAliveExchange(request: string): Promise<{ out: string; closedAfterMs: number | undefined; keepAlive: boolean | undefined }> {
  let keepAlive: boolean | undefined
  const transport = new NodeHttpTransport((req, res) => { keepAlive = req.keepAlive; res.send(200, {}, 'ok') })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const exchange = await wireExchange(address.port, [{ data: request, afterMs: 0 }], CLOSE_WITHIN_MS / 2)
    return { ...exchange, keepAlive }
  } finally {
    await transport.close(0)
  }
}

test('an HTTP/1.0 request without Connection: keep-alive reports keepAlive false and is closed', async () => {
  const { out, closedAfterMs, keepAlive } = await keepAliveExchange('GET / HTTP/1.0\r\n\r\n')
  assert.equal(keepAlive, false)
  assert.match(out, /^connection: close$/im)
  assert.ok(closedAfterMs !== undefined && closedAfterMs < CLOSE_WITHIN_MS / 2)
})

test('an HTTP/1.0 request with Connection: keep-alive reports keepAlive true and stays open', async () => {
  const { out, closedAfterMs, keepAlive } = await keepAliveExchange('GET / HTTP/1.0\r\nConnection: keep-alive\r\n\r\n')
  assert.equal(keepAlive, true)
  assert.match(out, /^connection: keep-alive$/im)
  assert.equal(closedAfterMs, undefined)
})

test('an HTTP/1.1 Connection: close request reports keepAlive false and is closed after the reply', async () => {
  const { closedAfterMs, keepAlive } = await keepAliveExchange('GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  assert.equal(keepAlive, false)
  assert.ok(closedAfterMs !== undefined && closedAfterMs < CLOSE_WITHIN_MS / 2)
})

test('a plain HTTP/1.1 request reports keepAlive true and stays open', async () => {
  const { closedAfterMs, keepAlive } = await keepAliveExchange('GET / HTTP/1.1\r\nHost: x\r\n\r\n')
  assert.equal(keepAlive, true)
  assert.equal(closedAfterMs, undefined)
})

const CONFIGURED_MAX_BODY_BYTES = 1024

for (const maxBodyBytes of [Number.NaN, Number.POSITIVE_INFINITY, 0, -1]) {
  test(`maxBodyBytes ${maxBodyBytes} is refused when the transport is built`, () => {
    assert.throws(() => new NodeHttpTransport(answerOk, { maxBodyBytes }), { name: 'RangeError', message: /maxBodyBytes must be a positive safe integer/ })
  })
}

test('a positive integer maxBodyBytes is accepted when the transport is built', () => {
  assert.doesNotThrow(() => new NodeHttpTransport(answerOk, { maxBodyBytes: CONFIGURED_MAX_BODY_BYTES }))
})

const CONFIGURED_MAX_HEADERS = 10
const HOST_FIELD = 'Host: x'

for (const maxHeaders of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0, 1.5]) {
  test(`maxHeaders ${maxHeaders} is refused when the transport is built`, () => {
    assert.throws(() => new NodeHttpTransport(answerOk, { maxHeaders }), { name: 'RangeError', message: /maxHeaders must be a positive safe integer/ })
  })
}

test('a positive integer maxHeaders is accepted when the transport is built', () => {
  assert.doesNotThrow(() => new NodeHttpTransport(answerOk, { maxHeaders: CONFIGURED_MAX_HEADERS }))
})

async function exchangeUnderFieldLimit(handler: RawHandler, request: string): Promise<string> {
  const transport = new NodeHttpTransport(handler, { maxHeaders: CONFIGURED_MAX_HEADERS })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    return (await wireExchange(address.port, [{ data: request, afterMs: 0 }])).out
  } finally {
    await transport.close()
  }
}

test('a request with one header more than maxHeaders gets 431, not a silent drop', async () => {
  const out = await exchangeUnderFieldLimit(answerOk, requestWithFields(CONFIGURED_MAX_HEADERS + 1, [HOST_FIELD]))
  assert.match(out, /^HTTP\/1\.1 431 /)
  assert.match(out, /connection: close/i)
})

test('a request with exactly maxHeaders headers is served', async () => {
  const out = await exchangeUnderFieldLimit(answerOk, requestWithFields(CONFIGURED_MAX_HEADERS, [HOST_FIELD]))
  assert.match(out, /^HTTP\/1\.1 200 /)
})

test('Expect: 100-continue with one header more than maxHeaders gets 431 and no 100', async () => {
  const fields = [HOST_FIELD, 'Content-Length: 3', 'Expect: 100-continue']
  const out = await exchangeUnderFieldLimit(answerOk, requestWithFields(CONFIGURED_MAX_HEADERS + 1, fields))
  assert.match(out, /^HTTP\/1\.1 431 /)
  assert.doesNotMatch(out, /100 Continue/)
})

// A proxy appends its X-Forwarded-For line after the client's. Were that line dropped, the client's own value would be the
// rightmost one, the one `trustProxy: 1` keys the rate limit on.
test("padding headers cannot remove a proxy's X-Forwarded-For from the rate-limit key", async () => {
  const forwardedFor: (string | undefined)[] = []
  const recording: RawHandler = (req, res) => { forwardedFor.push(req.headers['x-forwarded-for']); res.send(200, {}, 'ok') }
  const request = requestWithFields(CONFIGURED_MAX_HEADERS + 1, [HOST_FIELD, 'X-Forwarded-For: 203.0.113.9'], ['X-Forwarded-For: 198.51.100.1'])
  const out = await exchangeUnderFieldLimit(recording, request)
  assert.match(out, /^HTTP\/1\.1 431 /)
  assert.deepEqual(forwardedFor, [])
})
