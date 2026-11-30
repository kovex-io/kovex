import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpHeader } from '../src/support/http/http-header.ts'
import { Reply, appendHeader, copyReply, toReply, defaultReplyConverters, type ReplyConverter } from '../src/context/reply.ts'

class Money { cents: number; constructor(cents: number) { this.cents = cents } }

const money: ReplyConverter = (v) =>
  v instanceof Money ? new Reply(200, { 'content-type': 'application/vnd.money' }, String(v.cents)) : undefined

test('a custom converter placed first wins for its type', () => {
  const r = toReply(new Money(250), [money, ...defaultReplyConverters])
  assert.equal(r.headers['content-type'], 'application/vnd.money')
  assert.equal(r.body, '250')
})

test('values a custom converter declines fall through to the defaults', () => {
  const r = toReply({ a: 1 }, [money, ...defaultReplyConverters])
  assert.equal(r.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(r.body, '{"a":1}')
})

test('defaults convert each value kind', () => {
  assert.equal(toReply(undefined).status, 204)
  assert.equal(toReply(null).status, 204)
  assert.equal(toReply('hi').headers['content-type'], 'text/plain; charset=utf-8')
  assert.equal(toReply(Buffer.from('x')).headers['content-type'], 'application/octet-stream')
  assert.equal(toReply(new Uint8Array([1, 2])).headers['content-type'], 'application/octet-stream')
  const existing = new Reply(418, {}, null)
  assert.equal(toReply(existing), existing)
})

test('with no converter able to handle the value, toReply throws', () => {
  assert.throws(() => toReply('x', []), /No reply converter/)
})

test('unserializable values still throw from the JSON converter', () => {
  const cyc: Record<string, unknown> = {}; cyc.self = cyc
  assert.throws(() => toReply(cyc))
  assert.throws(() => toReply({ n: 1n }))
})

test('a Reply is never handed to converters, even greedy ones placed first', () => {
  const greedy: ReplyConverter = (v) => (typeof v === 'object' && v !== null ? new Reply(200, {}, 'HIJACKED') : undefined)
  const existing = new Reply(201, { 'x-a': '1' }, 'mine')
  assert.equal(toReply(existing, [greedy, ...defaultReplyConverters]), existing)
  assert.equal(toReply({ a: 1 }, [greedy, ...defaultReplyConverters]).body, 'HIJACKED') // still applies to plain values
})

test('appendHeader stores a first value as a plain string', () => {
  const reply = new Reply(200, {}, null)
  appendHeader(reply, HttpHeader.SetCookie, 'a=1')
  assert.equal(reply.headers[HttpHeader.SetCookie], 'a=1')
})

test('appendHeader adds a second value after the first', () => {
  const reply = new Reply(200, {}, null)
  appendHeader(reply, HttpHeader.SetCookie, 'a=1')
  appendHeader(reply, HttpHeader.SetCookie, 'b=2')
  assert.deepEqual(reply.headers[HttpHeader.SetCookie], ['a=1', 'b=2'])
})

test('appendHeader adds a value after a list', () => {
  const reply = new Reply(200, { [HttpHeader.SetCookie]: ['a=1', 'b=2'] }, null)
  appendHeader(reply, HttpHeader.SetCookie, 'c=3')
  assert.deepEqual(reply.headers[HttpHeader.SetCookie], ['a=1', 'b=2', 'c=3'])
})

test('copyReply gives the copy its own lower-case headers and lists', () => {
  const original = new Reply(200, { 'Content-Type': 'text/x', 'set-cookie': ['a=1'] }, 'b')
  const copy = copyReply(original)
  appendHeader(copy, 'set-cookie', 'b=2')
  assert.deepEqual(copy.headers, { 'content-type': 'text/x', 'set-cookie': ['a=1', 'b=2'] })
  assert.deepEqual(original.headers, { 'Content-Type': 'text/x', 'set-cookie': ['a=1'] })
  assert.equal(copy.body, 'b')
})
