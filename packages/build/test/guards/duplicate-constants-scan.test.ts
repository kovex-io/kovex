import { test } from 'node:test'
import assert from 'node:assert/strict'
import { duplicateConstants } from '../../../../test-support/guards/duplicate-constants.ts'

test('one name with one value in two files is reported once with both files', () => {
  const found = duplicateConstants([
    { file: 'a.ts', text: "const LINE_FEED = '\\n'" },
    { file: 'b.ts', text: "export const LINE_FEED = '\\n'" }
  ])
  assert.deepEqual(found.map((hit) => [hit.name, hit.files]), [['LINE_FEED', ['a.ts', 'b.ts']]])
})

test('one name with different values is not a duplicate', () => {
  assert.deepEqual(duplicateConstants([{ file: 'a.ts', text: 'const PORT = 1' }, { file: 'b.ts', text: 'const PORT = 2' }]), [])
})

test('a constant inside a function is not counted', () => {
  const inner = 'function f() { const PORT = 1 }'
  assert.deepEqual(duplicateConstants([{ file: 'a.ts', text: inner }, { file: 'b.ts', text: inner }]), [])
})

test('a name that is not upper snake case is not counted', () => {
  assert.deepEqual(duplicateConstants([{ file: 'a.ts', text: 'const port = 1' }, { file: 'b.ts', text: 'const port = 1' }]), [])
})

test('a value that is not a literal is not counted', () => {
  assert.deepEqual(duplicateConstants([{ file: 'a.ts', text: 'const PORT = compute()' }, { file: 'b.ts', text: 'const PORT = compute()' }]), [])
})
