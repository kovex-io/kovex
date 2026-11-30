import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findMagicNumbers } from '../../../test-support/guards/magic-scan.ts'

const flagged = (code: string) => findMagicNumbers(code).length > 0

test('plain numbers other than 0 and 1 are flagged', () => {
  assert.equal(flagged('run(42)'), true)
  assert.equal(flagged('const x = a * 1024'), true)
  assert.equal(flagged('x = 3.14'), true)
})

test('hidden forms are flagged too', () => {
  assert.equal(flagged('const label = `${seconds * 60} s`'), true) // inside a template expression
  assert.equal(flagged('x = 1e3'), true)
  assert.equal(flagged('x = .5'), true)
  assert.equal(flagged('x = 0b1010'), true)
  assert.equal(flagged('x = 0o17'), true)
  assert.equal(flagged('x = 10n'), true)
  assert.equal(flagged('const pattern = /^\\d{1,64}$/'), true) // regex quantifier
  assert.equal(flagged('const LIMIT = 5; run(42)'), true) // code sharing a line with a named constant
  assert.equal(flagged("import { a } from './a.ts'; run(7)"), true)
})

test('allowed forms are not flagged', () => {
  assert.equal(flagged('const MAX_ITEMS = 5'), false)
  assert.equal(flagged('export const TIMEOUT_MS: number = 30_000'), false)
  assert.equal(flagged('items[0]; x + 1; y.slice(0, -1)'), false)
  assert.equal(flagged('const pattern = /^\\d{1,}$/'), false)
  assert.equal(flagged('const text = "port 8080"'), false) // string content is not code
  assert.equal(flagged('// 42 in a comment\nconst y = 0'), false)
  assert.equal(flagged('/* 42 */ const y = 1'), false)
  assert.equal(flagged('const message = `value ${count} of ${total}`'), false)
})
