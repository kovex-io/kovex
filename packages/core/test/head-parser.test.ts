import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseRequestHead, validateTrailerField, BodyFramingKind } from '../src/server/head-parser.ts'
import { HttpParseError } from '../src/server/parse-error.ts'
import type { ParserLimits } from '../src/server/limits.ts'
import { ParserDefaults } from '../src/http/defaults.ts'
import { HttpStatus } from '../src/support/http/status.ts'

const parse = (text: string, limits: Partial<ParserLimits> = {}) =>
  parseRequestHead(text.replaceAll('\n', '\r\n'), { ...ParserDefaults, ...limits })

const statusOf = (text: string, limits: Partial<ParserLimits> = {}): number => {
  try { parse(text, limits); return 0 } catch (e) { return e instanceof HttpParseError ? e.status : -1 }
}

test('a simple GET yields the head and no body framing', () => {
  const { head, framing } = parse('GET /a?x=1 HTTP/1.1\nHost: x\nX-Foo:  bar ')
  assert.equal(head.method, 'GET')
  assert.equal(head.target, '/a?x=1')
  assert.equal(head.version, 1)
  assert.equal(head.headers['x-foo'], 'bar')
  assert.equal(head.hasBody, false)
  assert.equal(framing.kind, BodyFramingKind.None)
})

test('an absolute-form http or https target, in any case, is kept as the target', () => {
  for (const target of ['http://example.test/thing', 'HTTPS://example.test/thing?x=1', 'http://example.test']) {
    assert.equal(parse(`GET ${target} HTTP/1.1\nHost: example.test`).head.target, target)
  }
})

test('Content-Length frames a fixed body; zero means no body', () => {
  const fixed = parse('POST / HTTP/1.1\nHost: x\nContent-Length: 5')
  assert.deepEqual(fixed.framing, { kind: BodyFramingKind.Fixed, length: 5 })
  assert.equal(fixed.head.hasBody, true)
  assert.equal(parse('POST / HTTP/1.1\nHost: x\nContent-Length: 0').framing.kind, BodyFramingKind.None)
})

test('chunked transfer coding frames a chunked body and honours Expect', () => {
  const { head, framing } = parse('POST / HTTP/1.1\nHost: x\nTransfer-Encoding: Chunked\nExpect: 100-Continue')
  assert.equal(framing.kind, BodyFramingKind.Chunked)
  assert.equal(head.expectContinue, true)
})

test('duplicate list headers are joined; keep-alive follows the HTTP version', () => {
  assert.equal(parse('GET / HTTP/1.1\nHost: x\nAccept: a\nAccept: b').head.headers['accept'], 'a, b')
  assert.equal(parse('GET / HTTP/1.0').head.keepAlive, false)
  assert.equal(parse('GET / HTTP/1.0\nConnection: keep-alive').head.keepAlive, true)
  assert.equal(parse('GET / HTTP/1.1\nHost: x\nConnection: close').head.keepAlive, false)
  assert.equal(parse('GET / HTTP/1.1\nHost: x').head.keepAlive, true)
})

test('header maps have no prototype', () => {
  assert.equal(Object.getPrototypeOf(parse('GET / HTTP/1.1\nHost: x\n__proto__: y').head.headers), null)
})

test('request line problems', () => {
  assert.equal(statusOf('GET  / HTTP/1.1\nHost: x'), HttpStatus.BadRequest)
  assert.equal(statusOf('get\u0000 / HTTP/1.1\nHost: x'), HttpStatus.BadRequest)
  assert.equal(statusOf('GET ftp://evil/ HTTP/1.1\nHost: x'), HttpStatus.BadRequest)
  assert.equal(statusOf('GET / HTTP/2.0\nHost: x'), HttpStatus.HttpVersionNotSupported)
  assert.equal(statusOf('GET / HTTP/1.1x\nHost: x'), HttpStatus.BadRequest)
  assert.equal(statusOf(`GET /${'a'.repeat(100)} HTTP/1.1\nHost: x`, { maxUriBytes: 50 }), HttpStatus.UriTooLong)
})

test('header field problems', () => {
  assert.equal(statusOf('GET / HTTP/1.1'), HttpStatus.BadRequest)
  assert.equal(statusOf('GET / HTTP/1.1\nHost: a\nHost: b'), HttpStatus.BadRequest)
  assert.equal(statusOf('GET / HTTP/1.1\nHost: x\nX : y'), HttpStatus.BadRequest)
  assert.equal(statusOf('GET / HTTP/1.1\nHost: x\n folded: y'), HttpStatus.BadRequest)
  assert.equal(statusOf('GET / HTTP/1.1\nHost: x\nX: a\u0001b'), HttpStatus.BadRequest)
  assert.equal(statusOf('GET / HTTP/1.1\nHost: x\nA: 1\nB: 2', { maxHeaders: 1 }), HttpStatus.RequestHeaderFieldsTooLarge)
})

test('message framing problems', () => {
  const host = 'POST / HTTP/1.1\nHost: x\n'
  assert.equal(statusOf(`${host}Content-Length: 5\nTransfer-Encoding: chunked`), HttpStatus.BadRequest)
  assert.equal(statusOf(`${host}Content-Length: 5\nContent-Length: 6`), HttpStatus.BadRequest)
  assert.equal(statusOf(`${host}Content-Length: 5\nContent-Length: 5`), 0)
  assert.equal(statusOf(`${host}Content-Length: +5`), HttpStatus.BadRequest)
  assert.equal(statusOf(`${host}Transfer-Encoding: xchunked`), HttpStatus.NotImplemented)
  assert.equal(statusOf(`${host}Transfer-Encoding: chunked\nTransfer-Encoding: chunked`), HttpStatus.BadRequest)
  assert.equal(statusOf('POST / HTTP/1.0\nTransfer-Encoding: chunked'), HttpStatus.BadRequest)
  assert.equal(statusOf(`${host}Content-Length: 11`, { maxBodyBytes: 10 }), HttpStatus.ContentTooLarge)
})

test('protocol versions that are names of Object.prototype members are rejected, not looked up', () => {
  for (const name of ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty', 'isPrototypeOf']) {
    assert.equal(statusOf(`POST / ${name}\nTransfer-Encoding: chunked`), HttpStatus.BadRequest, name)
  }
})

const messageOf = (text: string): string => {
  try { parse(text); return '' } catch (e) { return e instanceof HttpParseError ? e.message : String(e) }
}

test('each rejection says what was wrong with the head', () => {
  const host = 'POST / HTTP/1.1\nHost: x\n'
  const cases: Array<[string, string]> = [
    ['GET / HTTP/1.1\nHost: x\nX: a\u0000b', 'Invalid control character in header'],
    ['GET  / HTTP/1.1\nHost: x', 'Malformed request line'],
    ['G(T / HTTP/1.1\nHost: x', 'Invalid method'],
    ['GET ftp://evil/ HTTP/1.1\nHost: x', 'Invalid request target'],
    ['GET / HTTP/1.1x\nHost: x', 'Malformed HTTP version'],
    ['GET / HTTP/1.1\nHost: x\nno-colon', 'Malformed header field'],
    ['GET / HTTP/1.1\nHost: x\nX : y', 'Invalid header name'],
    ['GET / HTTP/1.1\nHost: x\nX: a\u0001b', 'Invalid header value'],
    ['GET / HTTP/1.1\nHost: x\n folded: y', 'Obsolete line folding in header'],
    ['GET / HTTP/1.1\nHost: a\nHost: b', 'Duplicate Host header'],
    [`${host}Transfer-Encoding: chunked\nTransfer-Encoding: chunked`, 'Duplicate Transfer-Encoding header'],
    [`${host}Content-Length: 5\nContent-Length: 6`, 'Conflicting Content-Length headers'],
    ['GET / HTTP/1.1', 'Missing Host header'],
    ['POST / HTTP/1.0\nTransfer-Encoding: chunked', 'Transfer-Encoding is not valid in HTTP/1.0'],
    [`${host}Content-Length: 5\nTransfer-Encoding: chunked`, 'Both Transfer-Encoding and Content-Length present'],
    [`${host}Transfer-Encoding: xchunked`, 'Unsupported Transfer-Encoding'],
    [`${host}Content-Length: +5`, 'Invalid Content-Length']
  ]
  for (const [text, message] of cases) assert.equal(messageOf(text), message)
})

test('a malformed trailer field names the trailer section', () => {
  assert.throws(() => validateTrailerField('no-colon'), { message: 'Malformed trailer field' })
  assert.throws(() => validateTrailerField('X : y'), { message: 'Invalid trailer name' })
  assert.throws(() => validateTrailerField('X: a\u0001b'), { message: 'Invalid trailer value' })
  assert.throws(() => validateTrailerField(' folded: y'), { message: 'Obsolete line folding in trailer' })
})

test('repeated Cookie headers are joined with "; "', () => {
  assert.equal(parse('GET / HTTP/1.1\nHost: x\nCookie: a=1\nCookie: b=2').head.headers['cookie'], 'a=1; b=2')
})

test('other repeated headers are still joined with ", "', () => {
  assert.equal(parse('GET / HTTP/1.1\nHost: x\nAccept: a\nCookie: c=3\nAccept: b').head.headers['accept'], 'a, b')
})
