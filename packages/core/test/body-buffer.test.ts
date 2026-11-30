import { test } from 'node:test'
import assert from 'node:assert/strict'
import { BodyBuffer } from '../src/http/body-buffer.ts'
import { BodyBufferDefaults } from '../src/http/defaults.ts'
import { Bytes } from '../src/support/text/units.ts'

// A trickle long enough that growth by a fixed step would take hundreds of allocations, against about twenty for doubling.
const BODY_BYTES = Bytes.MiB
const MAX_BYTES = Bytes.MiB
const DOUBLINGS_TO_BODY = Math.ceil(Math.log2(BODY_BYTES)) + 1
const SMALL_MAX_BYTES = 8
const DECLARED_ABOVE_MAX = 4 * Bytes.MiB
const CAPPED_MAX_BYTES = 64 * Bytes.KiB
const GROWN_BODY_BYTES = 5000
const BYTE_VALUES = 256
const IDLE_BUFFERS = 32
const GROWTH_PIECE_BYTES = 1000
const DECLARED_GROWN_BYTES = 16 * BodyBufferDefaults.minimumBytes + GROWTH_PIECE_BYTES
const DECLARED_MEGABYTE = 1_000_000
const ONE_BYTE = Buffer.alloc(1)
const SIZE_CLASS_MULTIPLES: readonly number[] = [1, 2, 4, 8, 16]
const EXPECTED_SIZE_CLASSES = SIZE_CLASS_MULTIPLES.map((multiple) => multiple * BodyBufferDefaults.minimumBytes)
const SEQUENCE_BODY_BYTES = Math.max(...EXPECTED_SIZE_CLASSES)
const SEQUENCE_PIECE_BYTES = Bytes.KiB

const bodyBytes = (): Buffer => Buffer.from(Array.from({ length: BODY_BYTES }, (_, index) => index % BYTE_VALUES))

function appendByteByByte(buffer: BodyBuffer, bytes: Buffer): void {
  for (let index = 0; index < bytes.length; index++) assert.equal(buffer.append(bytes.subarray(index, index + 1)), true)
}

test('allocations stays at or under log2(n) + 1 for a 1-byte trickle', () => {
  const bytes = bodyBytes()
  const buffer = new BodyBuffer(MAX_BYTES, BODY_BYTES)
  appendByteByByte(buffer, bytes)
  assert.ok(buffer.allocations <= DOUBLINGS_TO_BODY, `${buffer.allocations} allocations for ${BODY_BYTES} bytes`)
  assert.equal(buffer.size, BODY_BYTES)
  assert.deepEqual(buffer.take(), bytes)
})

test('a body without a declared length grows by doubling, so its allocations stay logarithmic', () => {
  const bytes = bodyBytes()
  const buffer = new BodyBuffer(MAX_BYTES, undefined)
  appendByteByByte(buffer, bytes)
  assert.ok(buffer.allocations <= DOUBLINGS_TO_BODY, `${buffer.allocations} allocations for ${BODY_BYTES} bytes`)
  assert.deepEqual(buffer.take(), bytes)
})

test('storage grows through 4 KiB, 8 KiB, 16 KiB and on, each class double the last', () => {
  const buffer = new BodyBuffer(MAX_BYTES, undefined)
  const capacities: number[] = []
  for (let sent = 0; sent < SEQUENCE_BODY_BYTES; sent += SEQUENCE_PIECE_BYTES) {
    buffer.append(Buffer.alloc(SEQUENCE_PIECE_BYTES))
    if (capacities.at(-1) !== buffer.capacity) capacities.push(buffer.capacity)
  }
  assert.deepEqual(capacities, EXPECTED_SIZE_CLASSES)
})

test('one body byte against a declared 1 MB body takes storage of the minimum size', () => {
  const buffer = new BodyBuffer(MAX_BYTES, DECLARED_MEGABYTE)
  assert.equal(buffer.append(ONE_BYTE), true)
  assert.equal(buffer.capacity, BodyBufferDefaults.minimumBytes)
})

test('a first chunk above the minimum takes storage of the next power of two', () => {
  const buffer = new BodyBuffer(MAX_BYTES, DECLARED_MEGABYTE)
  assert.equal(buffer.append(Buffer.alloc(BodyBufferDefaults.minimumBytes + 1)), true)
  assert.equal(buffer.capacity, 2 * BodyBufferDefaults.minimumBytes)
})

test('take answers exactly the bytes appended, not the spare room of a grown buffer', () => {
  const buffer = new BodyBuffer(MAX_BYTES, undefined)
  buffer.append(Buffer.alloc(GROWN_BODY_BYTES))
  buffer.append(Buffer.alloc(1))
  const taken = buffer.take()
  assert.equal(taken.length, GROWN_BODY_BYTES + 1)
  assert.equal(taken.buffer.byteLength, taken.length)
})

test('append answers false once the body passes maxBytes, and keeps nothing past it', () => {
  const buffer = new BodyBuffer(SMALL_MAX_BYTES, undefined)
  assert.equal(buffer.append(Buffer.alloc(SMALL_MAX_BYTES)), true)
  assert.equal(buffer.append(Buffer.alloc(1)), false)
  assert.equal(buffer.size, SMALL_MAX_BYTES)
})

test('a declared length above maxBytes allocates at most maxBytes', () => {
  const buffer = new BodyBuffer(CAPPED_MAX_BYTES, DECLARED_ABOVE_MAX)
  assert.equal(buffer.append(Buffer.alloc(CAPPED_MAX_BYTES)), true)
  assert.equal(buffer.allocations, 1)
  assert.ok(buffer.take().buffer.byteLength <= CAPPED_MAX_BYTES)
})

test('a body that outgrows its declared length still arrives whole', () => {
  const buffer = new BodyBuffer(MAX_BYTES, 2)
  buffer.append(Buffer.from('ab'))
  buffer.append(Buffer.from('cd'))
  assert.equal(buffer.take().toString(), 'abcd')
})

test('a buffer with nothing appended takes an empty body', () => {
  assert.equal(new BodyBuffer(MAX_BYTES, 0).take().length, 0)
})

test('a body declared at 1 MiB with nothing appended holds no more than the minimum storage', () => {
  const before = process.memoryUsage().arrayBuffers
  const idle = Array.from({ length: IDLE_BUFFERS }, () => new BodyBuffer(MAX_BYTES, MAX_BYTES))
  const held = process.memoryUsage().arrayBuffers - before
  assert.equal(idle.length, IDLE_BUFFERS)
  assert.ok(held <= IDLE_BUFFERS * BodyBufferDefaults.minimumBytes, `${IDLE_BUFFERS} idle buffers declared at ${MAX_BYTES} bytes hold ${held} bytes`)
})

test("a declared body starts at its first chunk's size class and grows to exactly its declared length", () => {
  const buffer = new BodyBuffer(MAX_BYTES, DECLARED_GROWN_BYTES)
  let largest = 0
  for (let sent = 0; sent < DECLARED_GROWN_BYTES; sent += GROWTH_PIECE_BYTES) {
    buffer.append(Buffer.alloc(Math.min(GROWTH_PIECE_BYTES, DECLARED_GROWN_BYTES - sent)))
    if (sent === 0) assert.equal(buffer.capacity, BodyBufferDefaults.minimumBytes)
    largest = Math.max(largest, buffer.capacity)
  }
  assert.equal(largest, DECLARED_GROWN_BYTES)
  assert.equal(buffer.take().buffer.byteLength, DECLARED_GROWN_BYTES)
})

test('a body without a declared length never grows past maxBytes', () => {
  const buffer = new BodyBuffer(DECLARED_GROWN_BYTES, undefined)
  let largest = 0
  while (buffer.append(Buffer.alloc(GROWTH_PIECE_BYTES))) largest = Math.max(largest, buffer.capacity)
  assert.ok(largest <= DECLARED_GROWN_BYTES, `capacity reached ${largest} bytes`)
})
