import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ByteInput } from '../src/server/byte-input.ts'

const input = (text: string) => new ByteInput(Buffer.from(text, 'latin1'))

test('reports position, remaining and exhaustion', () => {
  const i = input('abcd')
  assert.equal(i.position, 0)
  assert.equal(i.remaining, 4)
  assert.equal(i.isExhausted, false)
  i.skip(4)
  assert.equal(i.remaining, 0)
  assert.equal(i.isExhausted, true)
})

test('take returns at most the requested bytes and advances', () => {
  const i = input('abcdef')
  assert.equal(i.take(2).toString(), 'ab')
  assert.equal(i.position, 2)
  assert.equal(i.take(100).toString(), 'cdef')
  assert.equal(i.isExhausted, true)
  assert.equal(i.take(3).length, 0)
})

test('indexOf is searched from the cursor and returns an absolute index or -1', () => {
  const i = input('ab\r\ncd\r\n')
  assert.equal(i.indexOf(Buffer.from('\r\n')), 2)
  i.skip(4)
  assert.equal(i.indexOf(Buffer.from('\r\n')), 6)
  assert.equal(i.indexOf(Buffer.from('zz')), -1)
})

test('readText decodes latin1 up to an index without moving the cursor', () => {
  const i = input('abc\xe9def')
  assert.equal(i.readText(4), 'abcé')
  assert.equal(i.position, 0)
})

test('skipTo jumps to an absolute index', () => {
  const i = input('abcdef')
  i.skipTo(3)
  assert.equal(i.take(10).toString(), 'def')
})

test('peek looks ahead without consuming and is undefined past the end', () => {
  const i = input('ab')
  assert.equal(i.peek(), 'a'.charCodeAt(0))
  assert.equal(i.peek(1), 'b'.charCodeAt(0))
  assert.equal(i.peek(2), undefined)
  assert.equal(i.position, 0)
})

test('leftover returns a copy of the unread bytes', () => {
  const source = Buffer.from('abcdef')
  const i = new ByteInput(source)
  i.skip(2)
  const rest = i.leftover()
  source.fill(0)
  assert.equal(rest.toString(), 'cdef')
})
