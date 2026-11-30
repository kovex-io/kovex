import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type, type TSchema } from 'typebox'
import { fileField } from '../src/plugins/forms/index.ts'
import { holdsFile } from '../src/support/schema/file-schema.ts'

const file = fileField()

const shapes: ReadonlyArray<readonly [string, TSchema]> = [
  ['a plain object', Type.Object({ avatar: file })],
  ['an array', Type.Object({ files: Type.Array(file) })],
  ['a union', Type.Union([Type.Object({ avatar: file }), Type.Object({ link: Type.String() })])],
  ['a nullable', Type.Object({ avatar: Type.Union([file, Type.Null()]) })],
  ['an optional', Type.Object({ avatar: Type.Optional(file) })],
  ['an intersect', Type.Intersect([Type.Object({ title: Type.String() }), Type.Object({ avatar: file })])],
  ['a record', Type.Record(Type.String(), file)],
  ['a tuple', Type.Tuple([Type.String(), file])]
]

for (const [name, schema] of shapes) {
  test(`a body schema holding a file in ${name} is an upload schema`, () => {
    assert.equal(holdsFile(schema), true)
  })
}

test('a body schema without a file is not an upload schema', () => {
  assert.equal(holdsFile(Type.Union([Type.Object({ title: Type.String() }), Type.Array(Type.String())])), false)
})

test('a body schema that reaches its file through a reference into $defs is an upload schema', () => {
  const referenced = Type.Cyclic({ Upload: Type.Object({ avatar: file }), Body: Type.Ref('Upload') }, 'Body')
  assert.equal(holdsFile(referenced), true)
})

test('a referenced body schema without a file is not an upload schema', () => {
  const referenced = Type.Cyclic({ Plain: Type.Object({ title: Type.String() }), Body: Type.Ref('Plain') }, 'Body')
  assert.equal(holdsFile(referenced), false)
})
