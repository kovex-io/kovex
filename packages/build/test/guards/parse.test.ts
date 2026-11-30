import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { parseSource, GuardParseError } from '../../../../test-support/guards/parse.ts'

describe('parseSource', () => {
  test('accepts standard decorators, private members, satisfies and import type', () => {
    const text = [
      "import type { Foo } from './foo.ts'",
      'function tag(v: unknown, c: ClassMethodDecoratorContext) { return v }',
      'class A { #secret = 1; @tag run(): number { return this.#secret } }',
      'export const config = { port: 3000 } satisfies { port: number }'
    ].join('\n')
    const sourceFile = parseSource('a.ts', text)
    assert.equal(sourceFile.fileName, 'a.ts')
  })

  test('throws a GuardParseError naming the file for invalid syntax', () => {
    assert.throws(() => parseSource('broken.ts', 'export const = ;'), (error: unknown) => {
      return error instanceof GuardParseError && error.message.includes('broken.ts')
    })
  })
})
