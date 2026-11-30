import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { importSpecifiers } from '../../../../test-support/guards/imports.ts'

const specifiers = (text: string) => importSpecifiers(text, 'sample.ts')

describe('import scanner', () => {
  test('a multi-line import is found', () => {
    assert.deepEqual(specifiers("import {\n  a,\n  b\n} from './multi.ts'"), ['./multi.ts'])
  })

  test('a side-effect import and a type import are found', () => {
    assert.deepEqual(specifiers("import './effect.ts'\nimport type { T } from './types.ts'"), ['./effect.ts', './types.ts'])
  })

  test('export * from is found', () => {
    assert.deepEqual(specifiers("export * from './star.ts'"), ['./star.ts'])
  })

  test('export { a } from is found', () => {
    assert.deepEqual(specifiers("export { a } from './named.ts'"), ['./named.ts'])
  })

  test('a dynamic import of a literal is found', () => {
    assert.deepEqual(specifiers("const x = await import('./x.ts')"), ['./x.ts'])
  })

  test('a require of a literal is found', () => {
    assert.deepEqual(specifiers("const y = require('./y.cjs')"), ['./y.cjs'])
  })

  test('a specifier inside a string or comment is not an import', () => {
    assert.deepEqual(specifiers("// import a from './comment.ts'\nconst text = \"import b from './string.ts'\""), [])
  })

  test('a dynamic import of a computed value has no specifier', () => {
    assert.deepEqual(specifiers('const z = await import(name)'), [])
  })
})
