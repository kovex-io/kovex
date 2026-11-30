import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { once } from 'node:events'
import { Readable } from 'node:stream'
import { NodeHttpTransport } from '../src/http/node-transport.ts'
import type { RawHandler } from '../src/http/transport.ts'
import { Ctx } from '../src/context/ctx.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { writeResponse, StreamingNotSupportedError, type WritableSocket } from '../src/server/response-writer.ts'

const TEXT = { 'content-type': 'text/plain' }
const CHUNKS = ['one', 'two', 'three']

async function withTransport(handler: RawHandler, use: (port: number) => Promise<void>): Promise<void> {
  const transport = new NodeHttpTransport(handler)
  const address = await transport.listen(0, '127.0.0.1')
  try {
    await use(address.port)
  } finally {
    await transport.close(100)
  }
}

const responseOf = (request: http.ClientRequest): Promise<http.IncomingMessage> =>
  new Promise((resolve, reject) => { request.once('response', resolve); request.once('error', reject) })

const sourceOf = (chunks: string[]): Readable => Readable.from(chunks.map((c) => Buffer.from(c)))

test('three chunks arrive in order, chunked, without a Content-Length', async () => {
  await withTransport((_req, res) => { res.send(200, TEXT, sourceOf(CHUNKS)) }, async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(response.headers.get('content-length'), null)
    assert.equal(response.headers.get('transfer-encoding'), 'chunked')
    assert.equal(await response.text(), CHUNKS.join(''))
  })
})

test('the client aborting after the first chunk destroys the source', async () => {
  const source = new Readable({ read() {} })
  await withTransport((_req, res) => { source.push('first'); res.send(200, TEXT, source) }, async (port) => {
    const req = http.get(`http://127.0.0.1:${port}/`)
    const incoming = await responseOf(req)
    await once(incoming, 'data')
    incoming.destroy()
    req.destroy()
    if (!source.destroyed) await once(source, 'close')
    assert.equal(source.destroyed, true)
  })
})

test('a source that fails after the first chunk closes the connection and the server survives', async () => {
  const source = new Readable({ read() {} })
  const errors: unknown[] = []
  let served = 0
  const transport = new NodeHttpTransport((_req, res) => {
    if (served++ > 0) { res.send(200, TEXT, sourceOf(CHUNKS)); return }
    source.push('first')
    res.send(200, TEXT, source)
  }, { onError: (e) => errors.push(e) })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const req = http.get(`http://127.0.0.1:${address.port}/`)
    req.on('error', () => {})
    const incoming = await responseOf(req)
    await once(incoming, 'data')
    incoming.on('error', () => {})
    const closed = new Promise((resolve) => incoming.once('close', resolve))
    source.destroy(new Error('source failed'))
    await closed
    assert.equal(incoming.complete, false)
    assert.equal(errors.length, 1)
    const next = await fetch(`http://127.0.0.1:${address.port}/`)
    assert.equal(next.status, 200)
    assert.equal(await next.text(), CHUNKS.join(''))
  } finally {
    await transport.close(100)
  }
})

test('a client abort is not reported through onError', async () => {
  const source = new Readable({ read() {} })
  const errors: unknown[] = []
  const transport = new NodeHttpTransport((_req, res) => { source.push('first'); res.send(200, TEXT, source) }, { onError: (e) => errors.push(e) })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const req = http.get(`http://127.0.0.1:${address.port}/`)
    req.on('error', () => {})
    const incoming = await responseOf(req)
    await once(incoming, 'data')
    incoming.on('error', () => {})
    req.destroy()
    if (!source.destroyed) await once(source, 'close')
    await new Promise((resolve) => setImmediate(resolve))
    assert.deepEqual(errors, [])
  } finally {
    await transport.close(100)
  }
})

test('framing headers from the handler are dropped from a streamed reply', async () => {
  await withTransport((_req, res) => { res.send(200, { ...TEXT, 'content-length': '1', 'Transfer-Encoding': 'identity' }, sourceOf(CHUNKS)) }, async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(response.headers.get('content-length'), null)
    assert.equal(response.headers.get('transfer-encoding'), 'chunked')
    assert.equal(await response.text(), CHUNKS.join(''))
  })
})

test('HEAD destroys the source unread and sends no body', async () => {
  const source = sourceOf(CHUNKS)
  await withTransport((_req, res) => { res.send(200, TEXT, source) }, async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' })
    assert.equal(await response.text(), '')
    assert.equal(source.destroyed, true)
  })
})

test('204 destroys the source unread', async () => {
  const source = sourceOf(CHUNKS)
  await withTransport((_req, res) => { res.send(204, {}, source) }, async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(response.status, 204)
    assert.equal(source.destroyed, true)
  })
})

test('304 destroys the source unread', async () => {
  const source = sourceOf(CHUNKS)
  await withTransport((_req, res) => { res.send(304, {}, source) }, async (port) => {
    const response = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(response.status, 304)
    assert.equal(source.destroyed, true)
  })
})

test('a streamed reply in flight during close() completes, then the connection closes', async () => {
  const source = new Readable({ read() {} })
  const transport = new NodeHttpTransport((_req, res) => { source.push('first'); res.send(200, TEXT, source) })
  const address = await transport.listen(0, '127.0.0.1')
  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/`)
    const closing = transport.close(5000)
    source.push('second')
    source.push(null)
    assert.equal(await response.text(), 'firstsecond')
    await closing
  } finally {
    await transport.close(100)
  }
})

test('ctx.stream makes a streaming reply from a Readable or an async iterable', async () => {
  const ctx = new Ctx({ method: 'GET', target: '/', version: 1, headers: {}, keepAlive: true, expectContinue: false, hasBody: false, body: Buffer.alloc(0), remoteAddress: undefined }, {}, createLogger({ level: 'silent' }))
  const readable = sourceOf(CHUNKS)
  assert.equal(ctx.stream(readable).body, readable)
  async function* chunks(): AsyncGenerator<Uint8Array> { yield Buffer.from('a') }
  const reply = ctx.stream(chunks(), { status: 201, contentType: 'text/csv' })
  assert.equal(reply.status, 201)
  assert.equal(reply.headers['content-type'], 'text/csv')
  assert.ok(reply.body instanceof Readable)
})

test('the own stack refuses a streamed body and names the transport', () => {
  const socket: WritableSocket = { destroyed: false, writableEnded: false, write: () => true, cork() {}, uncork() {} }
  const source = sourceOf(CHUNKS)
  assert.throws(
    () => { writeResponse(socket, { status: 200, body: source, keepAlive: true, http10: false, isHead: false, date: '' }) },
    (err: unknown) => err instanceof StreamingNotSupportedError && /NodeHttpTransport/.test(err.message)
  )
  assert.equal(source.destroyed, true)
})
