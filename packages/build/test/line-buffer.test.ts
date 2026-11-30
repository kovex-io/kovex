import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { PassThrough } from 'node:stream'
import { LineBuffer, forwardLines } from '../src/dev/line-buffer.ts'

const EURO = Buffer.from('€\n')
const FIRST_BYTE_END = 1

describe('LineBuffer', () => {
  test('a line split across two chunks is one line', () => {
    const buffer = new LineBuffer()
    assert.deepEqual(buffer.push('hel'), [])
    assert.deepEqual(buffer.push('lo\nwor'), ['hello'])
    assert.deepEqual(buffer.flush(), ['wor'])
  })

  test('a multi-byte character split across chunks is decoded once', () => {
    const buffer = new LineBuffer()
    assert.deepEqual(buffer.push(EURO.subarray(0, FIRST_BYTE_END)), [])
    assert.deepEqual(buffer.push(EURO.subarray(FIRST_BYTE_END)), ['€'])
  })

  test('CRLF ends a line', () => {
    assert.deepEqual(new LineBuffer().push('a\r\nb\n'), ['a', 'b'])
  })

  test('a CRLF split between two chunks is one terminator', () => {
    const buffer = new LineBuffer()
    assert.deepEqual(buffer.push('a\r'), [])
    assert.deepEqual(buffer.push('\nb\n'), ['a', 'b'])
  })

  test('flush on an empty buffer returns nothing', () => {
    assert.deepEqual(new LineBuffer().flush(), [])
  })

  test('flush resets the buffer', () => {
    const buffer = new LineBuffer()
    buffer.push('tail')
    buffer.flush()
    assert.deepEqual(buffer.flush(), [])
  })

  test('an empty line is kept', () => {
    assert.deepEqual(new LineBuffer().push('a\n\nb\n'), ['a', '', 'b'])
  })
})

describe('forwardLines', () => {
  test('the unterminated tail is emitted when the stream ends', async () => {
    const stream = new PassThrough()
    const lines: string[] = []
    forwardLines(stream, (line) => lines.push(line))
    stream.end('one\ntwo')
    await new Promise((resolve) => stream.on('close', resolve))
    assert.deepEqual(lines, ['one', 'two'])
  })

  test('a missing stream forwards nothing and its flush is harmless', () => {
    const lines: string[] = []
    forwardLines(null, (line) => lines.push(line))()
    assert.deepEqual(lines, [])
  })
})
