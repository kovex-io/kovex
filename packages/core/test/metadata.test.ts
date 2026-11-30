import '../src/controllers/metadata.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { record } from '../../../test-support/values.ts'

function mark(key: string) {
  return (_value: unknown, context: ClassMethodDecoratorContext) => {
    context.metadata[key] = true
  }
}

class C {
  @mark('seen') m() {}
}

test('Symbol.metadata exists and decorators receive a metadata object', () => {
  assert.equal(typeof Symbol.metadata, 'symbol')
  assert.equal(record(Reflect.get(C, Symbol.metadata)).seen, true)
})
