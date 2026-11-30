import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cloneData, cloneDefined, cloneOwned } from '../src/support/schema/clone-data.ts'

const bytes = Buffer.from('file contents')

test('cloneData returns a Buffer inside an object as the same Buffer', () => {
  assert.equal(cloneData({ file: bytes }).file, bytes)
})

test('cloneDefined returns a Buffer inside an array as the same Buffer', () => {
  assert.equal(cloneDefined([bytes])[0], bytes)
})

test('cloneData returns a Date and a class instance as they are', () => {
  class Box { readonly size = 1 }
  const when = new Date(0)
  const box = new Box()
  const copy = cloneData({ when, box })
  assert.equal(copy.when, when)
  assert.equal(copy.box, box)
})

test('cloneData still copies a plain object and keeps a null-prototype object null-prototype', () => {
  const plain = { a: { b: 1 } }
  const bare = Object.assign(Object.create(null), { a: 1 })
  assert.notEqual(cloneData(plain).a, plain.a)
  assert.equal(Object.getPrototypeOf(cloneData(bare)), null)
})

test('cloneOwned copies a class instance into a plain object and turns a Date into its JSON text and keeps a Buffer as it is', () => {
  class Box { readonly size = 1 }
  const when = new Date(0)
  const box = new Box()
  const copy = cloneOwned({ when, bytes, box })
  assert.equal(copy.when, when.toJSON())
  assert.equal(copy.bytes, bytes)
  assert.notEqual(copy.box, box)
  assert.deepEqual(copy.box, { size: 1 })
})

test('cloneOwned keeps a null-prototype object null-prototype and stores an own __proto__ key as a plain property', () => {
  const bare = Object.assign(Object.create(null), { a: 1 })
  const hostile = JSON.parse('{"__proto__":{"admin":true}}')
  const copy = cloneOwned({ bare, hostile })
  assert.equal(Object.getPrototypeOf(copy.bare), null)
  assert.equal(Object.getPrototypeOf(copy.hostile), Object.prototype)
  assert.ok(Object.hasOwn(copy.hostile, '__proto__'))
  assert.equal(Reflect.get(Object.prototype, 'admin'), undefined)
})

test('cloneOwned uses what toJSON returns for an instance', () => {
  class Member { id = '7'; passwordHash = 'secret'; toJSON(): { id: string } { return { id: this.id } } }
  assert.deepEqual(cloneOwned({ user: new Member() }), { user: { id: '7' } })
})

test('cloneOwned throws a TypeError for a cycle and copies a shared reference that is not a cycle', () => {
  const a: Record<string, unknown> = {}
  a.next = { back: a }
  assert.throws(() => cloneOwned(a), TypeError)
  const shared = { id: 1 }
  assert.deepEqual(cloneOwned({ x: shared, y: shared }), { x: { id: 1 }, y: { id: 1 } })
})
