import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpParser, HttpParseError } from '../src/server/index.ts'
import type { RequestHead } from '../src/index.ts'
import { first } from '../../../test-support/values.ts'

function parse(chunks: (string | Buffer)[], limits = {}) {
  const heads: RequestHead[] = []
  const bodies: string[] = []
  let cur: Buffer[] = []
  let ends = 0
  const p = new HttpParser({
    onHead: (h) => { heads.push(h); cur = [] },
    onBody: (c) => { cur.push(Buffer.from(c)) },
    onEnd: () => { bodies.push(Buffer.concat(cur).toString()); ends++ }
  }, limits)
  for (const c of chunks) p.push(typeof c === 'string' ? Buffer.from(c, 'latin1') : c)
  return { heads, bodies, ends, p }
}
const status = (chunks: string[], limits = {}) => {
  try { parse(chunks, limits); return 0 } catch (e) { return e instanceof HttpParseError ? e.status : -1 }
}

test('surrounding spaces and tabs are trimmed from a header value; other whitespace is kept', () => {
  const [tabbed] = parse(['GET / HTTP/1.1\r\nHost: x\r\nX-A: \tbar\t\r\n\r\n']).heads
  assert.equal(tabbed?.headers['x-a'], 'bar')
  const [nbsp] = parse(['GET / HTTP/1.1\r\nHost: x\r\nX-B: \u00a0bar\r\n\r\n']).heads
  assert.equal(nbsp?.headers['x-b'], '\u00a0bar')
})

test('Connection lists are matched case-insensitively, token by token, with spaces around each token', () => {
  const [close] = parse(['GET / HTTP/1.1\r\nHost: x\r\nConnection: upgrade , Close\r\n\r\n']).heads
  assert.equal(close?.keepAlive, false)
  const [keepAlive] = parse(['GET / HTTP/1.0\r\nConnection: upgrade ,  Keep-Alive \r\n\r\n']).heads
  assert.equal(keepAlive?.keepAlive, true)
  const [partial] = parse(['GET / HTTP/1.1\r\nHost: x\r\nConnection: closed\r\n\r\n']).heads
  assert.equal(partial?.keepAlive, true)
})

test('parses a simple GET', () => {
  const r = parse(['GET /a?x=1 HTTP/1.1\r\nHost: x\r\nX-Foo:  bar \r\n\r\n'])
  assert.equal(first(r.heads).method, 'GET')
  assert.equal(first(r.heads).target, '/a?x=1')
  assert.equal(first(r.heads).headers['x-foo'], 'bar')
  assert.equal(first(r.heads).keepAlive, true)
  assert.equal(r.ends, 1)
})

test('handles byte-by-byte delivery with content-length body', () => {
  const raw = 'POST /p HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nhello'
  const r = parse([...raw].map((c) => c))
  assert.equal(r.bodies[0], 'hello')
  assert.equal(r.ends, 1)
})

test('parses chunked body with extensions and trailers', () => {
  const r = parse(['POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n',
    '3;ext=1\r\nabc\r\n2\r\nde\r\n0\r\nTrailer-X: y\r\n\r\n'])
  assert.equal(r.bodies[0], 'abcde')
  assert.equal(r.ends, 1)
})

test('pipelined requests in one chunk', () => {
  const one = 'GET /1 HTTP/1.1\r\nHost: x\r\n\r\n'
  const two = 'POST /2 HTTP/1.1\r\nHost: x\r\nContent-Length: 2\r\n\r\nhi'
  const r = parse([one + two + one])
  assert.deepEqual(r.heads.map((h) => h.target), ['/1', '/2', '/1'])
  assert.equal(r.bodies[1], 'hi')
})

test('HTTP/1.0 defaults to close, keep-alive opt-in', () => {
  assert.equal(first(parse(['GET / HTTP/1.0\r\n\r\n']).heads).keepAlive, false)
  assert.equal(first(parse(['GET / HTTP/1.0\r\nConnection: keep-alive\r\n\r\n']).heads).keepAlive, true)
  assert.equal(first(parse(['GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n']).heads).keepAlive, false)
})

test('request smuggling vectors are rejected', () => {
  const H = 'POST / HTTP/1.1\r\nHost: x\r\n'
  assert.equal(status([H + 'Content-Length: 5\r\nTransfer-Encoding: chunked\r\n\r\n']), 400) // CL+TE
  assert.equal(status([H + 'Content-Length: 5\r\nContent-Length: 6\r\n\r\n']), 400)           // conflicting CL
  assert.equal(status([H + 'Transfer-Encoding : chunked\r\n\r\n']), 400)                      // space before colon
  assert.equal(status([H + 'Transfer-Encoding: chunked\r\n , identity\r\n\r\n']), 400)        // obs-fold
  assert.equal(status([H + 'Transfer-Encoding: xchunked\r\n\r\n']), 501)
  assert.equal(status([H + 'Content-Length: +5\r\n\r\n']), 400)
  assert.equal(status([H + 'Content-Length: 0x5\r\n\r\n']), 400)
  assert.equal(status(['GET / HTTP/1.1\r\nHost: x\nX: y\r\n\r\n']), 400)                       // bare LF
  assert.equal(status([H + 'X: a\rb\r\n\r\n']), 400)                                           // bare CR
  assert.equal(status([H + 'X: a\0b\r\n\r\n']), 400)                                           // NUL
  assert.equal(status(['GET / HTTP/1.1\r\nHost: a\r\nHost: b\r\n\r\n']), 400)                  // dup Host
  assert.equal(status(['GET / HTTP/1.1\r\n\r\n']), 400)                                        // missing Host
})

test('malformed chunk framing is rejected', () => {
  const H = 'POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n'
  assert.equal(status([H + 'zz\r\n']), 400)
  assert.equal(status([H + '3\r\nabcXX']), 400)
  assert.equal(status([H + '-1\r\n']), 400)
})

test('limits: header size, uri, count, body', () => {
  assert.equal(status(['GET / HTTP/1.1\r\nHost: x\r\nX: ' + 'a'.repeat(200)], { maxHeaderBytes: 100 }), 431)
  assert.equal(status(['GET /' + 'a'.repeat(100) + ' HTTP/1.1\r\nHost: x\r\n\r\n'], { maxUriBytes: 50 }), 414)
  assert.equal(status(['GET / HTTP/1.1\r\nHost: x\r\nA: 1\r\nB: 2\r\n\r\n'], { maxHeaders: 2 }), 431)
  assert.equal(status(['POST / HTTP/1.1\r\nHost: x\r\nContent-Length: 11\r\n\r\n'], { maxBodyBytes: 10 }), 413)
  assert.equal(status(['POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\nb\r\n'], { maxBodyBytes: 10 }), 413)
})

test('invalid request line / version / target', () => {
  assert.equal(status(['GET  / HTTP/1.1\r\nHost: x\r\n\r\n']), 400)
  assert.equal(status(['GET ftp://evil/ HTTP/1.1\r\nHost: x\r\n\r\n']), 400)
  assert.equal(status(['GET / HTTP/2.0\r\nHost: x\r\n\r\n']), 505)
  assert.equal(status(['GET / HTTP/1.1x\r\nHost: x\r\n\r\n']), 400)
  assert.equal(status(['get\u0000 / HTTP/1.1\r\nHost: x\r\n\r\n']), 400)
})

test('headers object has no prototype (no __proto__ pollution)', () => {
  const r = parse(['GET / HTTP/1.1\r\nHost: x\r\n__proto__: polluted\r\n\r\n'])
  assert.equal(Object.getPrototypeOf(first(r.heads).headers), null)
  assert.equal(Reflect.get({}, 'polluted'), undefined)
})

test('parser stays dead after an error', () => {
  const heads: unknown[] = []
  const p = new HttpParser({ onHead: (h) => heads.push(h), onBody() {}, onEnd() {} })
  assert.throws(() => p.push(Buffer.from('BAD\r\n\r\n')), HttpParseError)
  p.push(Buffer.from('GET / HTTP/1.1\r\nHost: x\r\n\r\n'))
  assert.equal(heads.length, 0)
})

test('chunk-size lines with control characters are rejected', () => {
  const H = 'POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n'
  assert.equal(status([H + '3;a=\u0000b\r\nabc\r\n0\r\n\r\n']), 400)
  assert.equal(status([H + '3;a\nb\r\nabc\r\n0\r\n\r\n']), 400)
  assert.equal(status([H + '3\r\nabc\r\n0;x=\u0001\r\n\r\n']), 400)
  assert.equal(status([H + '3;ext=ok\r\nabc\r\n0\r\n\r\n']), 0)
})

test('trailer fields are validated like headers', () => {
  const H = 'POST / HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n'
  assert.equal(status([H + 'Good: yes\r\n\r\n']), 0)
  assert.equal(status([H + 'Bad\u0000: yes\r\n\r\n']), 400)
  assert.equal(status([H + 'Bad: va\nlue\r\n\r\n']), 400)
  assert.equal(status([H + 'no-colon-here\r\n\r\n']), 400)
  assert.equal(status([H + ' folded: x\r\n\r\n']), 400)
  assert.equal(status([H + 'Bad Name: x\r\n\r\n']), 400)
})

test('after an error the parser is dead and still reports being inside a message', () => {
  const p = new HttpParser({ onHead() {}, onBody() {}, onEnd() {} })
  assert.equal(p.inMessage, false)
  assert.throws(() => p.push(Buffer.from('BAD\r\n\r\n')), HttpParseError)
  assert.equal(p.dead, true)
  assert.equal(p.inMessage, true)
})

function messageStatesSeenByCallbacks(raw: string): string[] {
  const seen: string[] = []
  const parser: HttpParser = new HttpParser({
    onHead: (head) => { seen.push(`head(${head.target}) inMessage=${parser.inMessage}`) },
    onBody() {},
    onEnd: () => { seen.push(`end inMessage=${parser.inMessage}`) }
  })
  parser.push(Buffer.from(raw, 'latin1'))
  return seen
}

test('inMessage inside callbacks: true while a body is pending, false once the message ends', () => {
  assert.deepEqual(messageStatesSeenByCallbacks('GET /a HTTP/1.1\r\nHost: x\r\n\r\n'), ['head(/a) inMessage=false', 'end inMessage=false'])
  assert.deepEqual(messageStatesSeenByCallbacks('POST /b HTTP/1.1\r\nHost: x\r\nContent-Length: 3\r\n\r\nabc'), ['head(/b) inMessage=true', 'end inMessage=false'])
  assert.deepEqual(
    messageStatesSeenByCallbacks('POST /c HTTP/1.1\r\nHost: x\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n'),
    ['head(/c) inMessage=true', 'end inMessage=false']
  )
})
