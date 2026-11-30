import { test } from 'node:test'
import assert from 'node:assert/strict'
import { JsonDefaults, parseJsonSafely } from '../src/support/schema/safe-json.ts'

const FORBIDDEN = { name: 'SyntaxError', message: /Forbidden key/ }
const DEEP_BODY_LEVELS = 5_000
const LARGE_ITEMS = 100_000
const LONG_ARRAY_ITEMS = 500_000
const TIMED_RUNS = 20
const ALLOWED_SLOWDOWN = 2

function nestedArrays(depth: number): string {
  return `${'['.repeat(depth)}"constructor"${']'.repeat(depth)}`
}

// The fastest run is the closest to the real cost: machine load only ever adds time to a sample.
function fastestMs(run: () => void): number {
  let fastest = Infinity
  for (let i = 0; i < TIMED_RUNS; i++) {
    const startedAt = performance.now()
    run()
    fastest = Math.min(fastest, performance.now() - startedAt)
  }
  return fastest
}

test('__proto__ at any depth is refused', () => {
  assert.throws(() => parseJsonSafely('{"__proto__":{"polluted":1}}'), FORBIDDEN)
  assert.throws(() => parseJsonSafely('{"a":{"b":{"__proto__":1}}}'), FORBIDDEN)
  assert.throws(() => parseJsonSafely('[1,[{"__proto__":{}}]]'), FORBIDDEN)
})

test('__proto__ spelled with escapes is refused', () => {
  assert.throws(() => parseJsonSafely('{"\\u005f_proto__":1}'), FORBIDDEN)
})

test('constructor.prototype is refused', () => {
  assert.throws(() => parseJsonSafely('{"constructor":{"prototype":{"polluted":1}}}'), FORBIDDEN)
  assert.throws(() => parseJsonSafely('[{"a":{"constructor":{"prototype":1}}}]'), FORBIDDEN)
  assert.throws(() => parseJsonSafely('{"\\u0063onstructor":{"prototype":{}}}'), FORBIDDEN)
})

test('a constructor key with a plain value is kept', () => {
  for (const text of ['{"constructor":"Acme Ltd"}', '{"constructor":{"name":"x"}}', '{"constructor":null}', '{"constructor":["prototype"]}']) {
    assert.deepEqual(parseJsonSafely(text), JSON.parse(text))
  }
})

test('the words inside a string value are not refused', () => {
  const text = '{"note":"__proto__ and constructor","escaped":"\\u0041"}'
  assert.deepEqual(parseJsonSafely(text), JSON.parse(text))
})

test('malformed JSON is still a SyntaxError', () => {
  assert.throws(() => parseJsonSafely('{"a":'), SyntaxError)
})

test('a body at the depth limit that mentions constructor is walked', () => {
  assert.doesNotThrow(() => parseJsonSafely(nestedArrays(JsonDefaults.maxDepth)))
})

test('JSON nested one level past the limit is refused as invalid', () => {
  assert.throws(() => parseJsonSafely(nestedArrays(JsonDefaults.maxDepth + 1)), SyntaxError)
})

test('JSON nested at the limit parses', () => {
  const text = `${'{"a":'.repeat(JsonDefaults.maxDepth)}1${'}'.repeat(JsonDefaults.maxDepth)}`
  assert.deepEqual(parseJsonSafely(text), JSON.parse(text))
})

test('brackets inside strings do not count towards the depth', () => {
  const text = JSON.stringify({ note: '['.repeat(JsonDefaults.maxDepth * 2), quoted: '\\"[[[[' })
  assert.deepEqual(parseJsonSafely(text), JSON.parse(text))
})

test('a 10 KB body nested 5,000 levels is refused as invalid', () => {
  assert.throws(() => parseJsonSafely(nestedArrays(DEEP_BODY_LEVELS)), SyntaxError)
})

test('a very long array that mentions constructor is walked without a RangeError', () => {
  const text = JSON.stringify(['constructor', ...Array.from({ length: LONG_ARRAY_ITEMS }, (_, i) => i)])
  const parsed = parseJsonSafely(text)
  assert.ok(Array.isArray(parsed))
  assert.equal(parsed.length, LONG_ARRAY_ITEMS + 1)
})

test('a body without the marker text is never walked', () => {
  const small = JSON.stringify(Array.from({ length: 10_000 }, (_, i) => ({ id: i })))
  assert.deepEqual(parseJsonSafely(small), JSON.parse(small))
  const large = JSON.stringify(Array.from({ length: LARGE_ITEMS }, (_, i) => ({ a: i })))
  assert.ok(large.length >= 800_000, `body is ${large.length} characters`)
  const plain = fastestMs(() => { JSON.parse(large) })
  const safe = fastestMs(() => { parseJsonSafely(large) })
  assert.ok(safe < plain * ALLOWED_SLOWDOWN, `parseJsonSafely ${safe.toFixed(2)} ms against JSON.parse ${plain.toFixed(2)} ms`)
})
