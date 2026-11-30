import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CharCode } from '../src/support/text/char-code.ts'
import { Bytes, Duration, Radix, seconds } from '../src/support/text/units.ts'
import { Encoding } from '../src/support/text/encoding.ts'
import { HttpVersion, LineBreak, ContinueResponse, SocketEvent } from '../src/http/protocol.ts'
import { ParserDefaults, ServerDefaults } from '../src/http/defaults.ts'

test('character codes', () => {
  assert.deepEqual({ ...CharCode }, { Tab: 9, LineFeed: 10, CarriageReturn: 13, Space: 32, DoubleQuote: 34, Hyphen: 45, Slash: 47, OpenBracket: 91, Backslash: 92, CloseBracket: 93, OpenBrace: 123, CloseBrace: 125 })
})

test('units', () => {
  assert.equal(Bytes.KiB, 1024)
  assert.equal(Bytes.MiB, 1024 * 1024)
  assert.equal(Duration.Second, 1000)
  assert.equal(seconds(2), 2000)
  assert.equal(Radix.Hex, 16)
  assert.equal(Encoding.Latin1, 'latin1')
})

test('protocol constants', () => {
  assert.equal(HttpVersion.Http10, 'HTTP/1.0')
  assert.equal(HttpVersion.Http11, 'HTTP/1.1')
  assert.equal(LineBreak.Crlf.length, 2)
  assert.equal(LineBreak.EndOfHead.length, 4)
  assert.equal(LineBreak.Crlf.toString(), '\r\n')
  assert.equal(ContinueResponse, 'HTTP/1.1 100 Continue\r\n\r\n')
  assert.deepEqual({ ...SocketEvent }, { Data: 'data', End: 'end', Error: 'error', Finish: 'finish', Drain: 'drain', Close: 'close' })
})

test('defaults match the values previously hard-coded in the parser and server', () => {
  assert.deepEqual({ ...ParserDefaults }, {
    maxHeaderBytes: 16384, maxUriBytes: 8192, maxHeaders: 100, maxBodyBytes: 1048576,
    maxChunkLineBytes: 128, maxMethodLength: 32, maxChunkSizeHexDigits: 13, maxContentLengthDigits: 15
  })
  assert.deepEqual({ ...ServerDefaults }, {
    host: '127.0.0.1', headersTimeoutMs: 10000, requestTimeoutMs: 30000, keepAliveTimeoutMs: 5000,
    closeGraceMs: 10000, maxRequestsPerSocket: 0, maxPipelined: 16
  })
})
