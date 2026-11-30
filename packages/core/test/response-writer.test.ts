import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeResponse, type WritableSocket } from '../src/server/response-writer.ts'
import { first } from '../../../test-support/values.ts'

function fakeSocket(overrides: Partial<WritableSocket> = {}) {
  const writes: string[] = []
  const calls: string[] = []
  const socket: WritableSocket = {
    destroyed: false, writableEnded: false,
    write: (data: string | Uint8Array) => { writes.push(Buffer.from(data).toString()); calls.push('write'); return true },
    cork: () => { calls.push('cork') }, uncork: () => { calls.push('uncork') },
    ...overrides
  }
  return { socket, writes, calls }
}
const base = { keepAlive: true, http10: false, isHead: false, date: 'Tue, 14 Nov 2023 22:13:20 GMT' }

test('a normal response is one write: the head followed by the body', () => {
  const { socket, writes, calls } = fakeSocket()
  writeResponse(socket, { ...base, status: 200, headers: { 'x-a': '1' }, body: 'hello' })
  assert.deepEqual(calls, ['write'])
  assert.equal(writes.length, 1)
  const [wire = ''] = writes
  assert.match(wire, /^HTTP\/1\.1 200 OK\r\n/)
  assert.match(wire, /content-length: 5\r\n/)
  assert.match(wire, /x-a: 1\r\n/)
  assert.match(wire, /\r\n\r\nhello$/)
})

test('HEAD writes the head with the length but no body', () => {
  const { socket, writes } = fakeSocket()
  writeResponse(socket, { ...base, isHead: true, status: 200, body: 'hello' })
  assert.equal(writes.length, 1)
  assert.match(first(writes), /content-length: 5\r\n/)
})

test('statuses that forbid a body write no body and no content-length', () => {
  for (const status of [100, 204, 304]) {
    const { socket, writes } = fakeSocket()
    writeResponse(socket, { ...base, status, body: 'ignored' })
    assert.equal(writes.length, 1, String(status))
    assert.doesNotMatch(first(writes), /content-length/i, String(status))
  }
})

test('an empty body writes only the head with content-length 0', () => {
  const { socket, writes } = fakeSocket()
  writeResponse(socket, { ...base, status: 200, body: null })
  assert.equal(writes.length, 1)
  assert.match(first(writes), /content-length: 0\r\n/)
})

test('connection headers follow keep-alive and HTTP version', () => {
  const headOf = (overrides: Partial<typeof base>) => {
    const { socket, writes } = fakeSocket()
    writeResponse(socket, { ...base, status: 200, body: null, ...overrides })
    return first(writes)
  }
  assert.match(headOf({ keepAlive: false }), /connection: close\r\n/)
  assert.match(headOf({ http10: true }), /connection: keep-alive\r\n/)
  assert.doesNotMatch(headOf({}), /connection:/)
})

test('a destroyed or ended socket receives nothing', () => {
  for (const state of [{ destroyed: true }, { writableEnded: true }]) {
    const { socket, writes } = fakeSocket(state)
    writeResponse(socket, { ...base, status: 200, body: 'x' })
    assert.equal(writes.length, 0)
  }
})

test('unsafe header values are rejected before anything is written', () => {
  const { socket, writes } = fakeSocket()
  assert.throws(() => writeResponse(socket, { ...base, status: 200, headers: { 'x-bad': 'a\r\nb' }, body: null }), /Unsafe response header/)
  assert.equal(writes.length, 0)
})

// The head is written as Latin-1, so the bytes on the wire are recorded with that encoding.
function wireBytes(writes: readonly Buffer[]): Buffer {
  return Buffer.concat(writes)
}
function recordingSocket() {
  const chunks: Buffer[] = []
  const socket: WritableSocket = {
    destroyed: false, writableEnded: false,
    write: (data: string | Uint8Array, encoding?: BufferEncoding) => {
      chunks.push(typeof data === 'string' ? Buffer.from(data, encoding) : Buffer.from(data))
      return true
    },
    cork: () => undefined, uncork: () => undefined
  }
  return { socket, chunks }
}
const CONTROL_CHARACTERS = [0x01, 0x1f, 0x7f] as const

test('a header value with a character above U+00FF is rejected before anything is written', () => {
  const { socket, writes } = fakeSocket()
  const value = '/next?x=okčĊSet-Cookie: pwned=1'
  assert.throws(() => writeResponse(socket, { ...base, status: 302, headers: { location: value }, body: null }), /Unsafe response header: "location"/)
  assert.equal(writes.length, 0)
})

for (const code of CONTROL_CHARACTERS) {
  test(`control character ${code} in a header value is rejected`, () => {
    const { socket, writes } = fakeSocket()
    const value = `a${String.fromCharCode(code)}b`
    assert.throws(() => writeResponse(socket, { ...base, status: 200, headers: { 'x-a': value }, body: null }), /Unsafe response header/)
    assert.equal(writes.length, 0)
  })
}

test('tab and Latin-1 characters in a header value are sent unchanged', () => {
  const { socket, chunks } = recordingSocket()
  writeResponse(socket, { ...base, status: 200, headers: { 'x-tab': 'a\tb', 'x-cafe': 'café' }, body: null })
  const wire = wireBytes(chunks)
  assert.ok(wire.includes(Buffer.from([0x61, 0x09, 0x62])))
  assert.ok(wire.includes(Buffer.from([0x63, 0x61, 0x66, 0xe9])))
})

test('each value of a header list is written on its own line', () => {
  const { socket, writes } = fakeSocket()
  writeResponse(socket, { ...base, status: 200, headers: { 'set-cookie': ['a=1', 'b=2'] }, body: null })
  assert.match(first(writes), /set-cookie: a=1\r\nset-cookie: b=2\r\n/)
})

test('an unsafe value inside a header list is refused', () => {
  const { socket } = fakeSocket()
  assert.throws(() => writeResponse(socket, { ...base, status: 200, headers: { 'set-cookie': ['a=1', 'b=2\r\nx: y'] }, body: null }), /Unsafe response header/)
})
