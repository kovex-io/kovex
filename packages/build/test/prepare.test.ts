import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { generatePrepare } from '../src/validators/prepare.ts'
import { runPrepare } from './helpers/run-prepare.ts'
import { record } from '../../../test-support/values.ts'

describe('generatePrepare', () => {
  // A query or params object arrives without a prototype.
  const prototypeLess = (values: Record<string, unknown>): Record<string, unknown> => Object.assign(Object.create(null), values)


  describe('coerced query', () => {
    const schema = Type.Object({
      limit: Type.Optional(Type.Integer()),
      flag: Type.Optional(Type.Boolean()),
      q: Type.Optional(Type.String())
    })
    const options = { coerce: true as const }

    test('a query object without a prototype gives a converted object without one', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, prototypeLess({ limit: '10', flag: 'true', q: 'x' }))
      assert.ok(output)
      assert.deepEqual(Object.prototype.toString.call(output), '[object Object]')
      assert.equal(output.limit, 10)
      assert.equal(output.flag, true)
      assert.equal(output.q, 'x')
      assert.equal(Object.getPrototypeOf(output), null)
    })

    test('returns empty object for empty input', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, prototypeLess({}))
      assert.ok(output)
      assert.deepEqual(Object.prototype.toString.call(output), '[object Object]')
      assert.deepEqual(Object.keys(output), [])
      assert.equal(Object.getPrototypeOf(output), null)
    })
  })

  describe('query coercion contract', () => {
    const schema = Type.Object({
      limit: Type.Optional(Type.Integer()),
      page: Type.Optional(Type.Integer())
    })

    test('a stringly integer in query is coerced under coerce:true', () => {
      const result = generatePrepare(schema, { coerce: true as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { limit: '10', page: '2' })
      assert.ok(output)
      assert.equal(output.limit, 10)
      assert.equal(output.page, 2)
    })

    test('a stringly integer in query is rejected under coerce:false', () => {
      const result = generatePrepare(schema, { coerce: false as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { limit: '10', page: '2' })
      assert.equal(output, undefined)
    })

    test('an integer in the body is accepted as a JSON number under coerce:false', () => {
      const bodySchema = Type.Object({
        count: Type.Integer()
      })
      const result = generatePrepare(bodySchema, { coerce: false as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { count: 42 })
      assert.ok(output)
      assert.equal(output.count, 42)
    })

    test('an integer in the body is accepted as a JSON number under coerce:true', () => {
      const bodySchema = Type.Object({
        count: Type.Integer()
      })
      const result = generatePrepare(bodySchema, { coerce: true as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { count: 42 })
      assert.ok(output)
      assert.equal(output.count, 42)
    })
  })

  describe('nested body object does not use coercing leaves', () => {
    const schema = Type.Object({
      user: Type.Object({
        age: Type.Integer()
      })
    })

    test('nested integer leaf rejects string input even when root coerce:true', () => {
      const result = generatePrepare(schema, { coerce: true as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { user: { age: '25' } })
      assert.equal(output, undefined)
    })

    test('nested integer leaf accepts number input when root coerce:true', () => {
      const result = generatePrepare(schema, { coerce: true as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { user: { age: 25 } })
      assert.ok(output)
      assert.equal(record(output.user).age, 25)
    })

    test('nested integer leaf accepts number input when root coerce:false', () => {
      const result = generatePrepare(schema, { coerce: false as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { user: { age: 25 } })
      assert.ok(output)
      assert.equal(record(output.user).age, 25)
    })
  })

  describe('rejects non-canonical numbers', () => {
    const schema = Type.Object({ limit: Type.Integer() })
    const options = { coerce: true as const }

    for (const [name, input] of [
      ['leading zeros', { limit: '007' }],
      ['scientific notation', { limit: '1e3' }],
      ['leading space', { limit: ' 1' }],
      ['leading plus', { limit: '+1' }],
      ['decimal point', { limit: '1.0' }],
      ['negative zero', { limit: '-0' }],
      ['too large for safe integer', { limit: '9007199254740993' }],
      ['empty string', { limit: '' }]
    ]) {
      test(`rejects ${name}`, () => {
        const result = generatePrepare(schema, options)
        assert.equal(result.ok, true)
        const output = runPrepare(result.code, input)
        assert.equal(output, undefined)
      })
    }
  })

  describe('rejects invalid booleans', () => {
    const schema = Type.Object({ flag: Type.Boolean() })
    const options = { coerce: true as const }

    for (const [name, input] of [
      ['uppercase TRUE', { flag: 'TRUE' }],
      ['string 1', { flag: '1' }]
    ]) {
      test(`rejects ${name}`, () => {
        const result = generatePrepare(schema, options)
        assert.equal(result.ok, true)
        const output = runPrepare(result.code, input)
        assert.equal(output, undefined)
      })
    }
  })

  describe('rejects arrays', () => {
    const schema = Type.Object({ limit: Type.Integer() })
    const options = { coerce: true as const }

    test('rejects array input', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { limit: ['1', '2'] })
      assert.equal(output, undefined)
    })
  })

  describe('rejects unknown keys', () => {
    const schema = Type.Object({ limit: Type.Integer() })
    const options = { coerce: true as const }

    test('rejects unknown key', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { unknown: '1' })
      assert.equal(output, undefined)
    })
  })

  describe('rejects non-object input', () => {
    const schema = Type.Object({ limit: Type.Integer() })
    const options = { coerce: true as const }

    for (const [name, input] of [
      ['string', 'text'],
      ['null', null],
      ['array', []]
    ]) {
      test(`rejects ${name}`, () => {
        const result = generatePrepare(schema, options)
        assert.equal(result.ok, true)
        const output = runPrepare(result.code, input)
        assert.equal(output, undefined)
      })
    }
  })

  describe('body with nested object', () => {
    const schema = Type.Object({
      name: Type.String(),
      address: Type.Object({ zip: Type.String() }),
      n: Type.Optional(Type.Integer())
    })
    const options = { coerce: false as const }

    test('returns equivalent object for valid input', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const input = { name: 'Alice', address: { zip: '12345' } }
      const output = runPrepare(result.code, input)
      assert.ok(output)
      assert.equal(output.name, 'Alice')
      assert.equal(record(output.address).zip, '12345')
      assert.equal(Object.getPrototypeOf(output), Object.prototype)
      assert.equal(Object.getPrototypeOf(output.address), Object.prototype)
    })

    test('rejects unknown key at root', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { name: 'Alice', unknown: 1 })
      assert.equal(output, undefined)
    })

    test('rejects unknown key at nested depth', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { name: 'Alice', address: { zip: '12345', extra: 1 } })
      assert.equal(output, undefined)
    })

    test('rejects wrong leaf type', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { name: 'Alice', address: { zip: 12345 } })
      assert.equal(output, undefined)
    })

    test('rejects __proto__ at root', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const input = JSON.parse('{"__proto__":{"x":1},"name":"a"}')
      const output = runPrepare(result.code, input)
      assert.equal(output, undefined)
    })

    test('rejects constructor at root', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const input = { name: 'a', constructor: { x: 1 } }
      const output = runPrepare(result.code, input)
      assert.equal(output, undefined)
    })
  })

  describe('const and enum strings', () => {
    const schema = Type.Object({
      status: Type.Enum(['active', 'inactive'] as const),
      role: Type.Enum(['admin', 'user', 'guest'] as const)
    })
    const options = { coerce: false as const }

    test('accepts valid enum value', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { status: 'active', role: 'admin' })
      assert.ok(output)
      assert.deepEqual(Object.prototype.toString.call(output), '[object Object]')
      assert.equal(output.status, 'active')
      assert.equal(output.role, 'admin')
      assert.equal(Object.getPrototypeOf(output), Object.prototype)
    })

    test('rejects invalid enum value', () => {
      const result = generatePrepare(schema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { status: 'unknown', role: 'admin' })
      assert.equal(output, undefined)
    })

    test('accepts valid const value', () => {
      const constSchema = Type.Object({
        status: Type.Literal('active')
      })
      const result = generatePrepare(constSchema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { status: 'active' })
      assert.ok(output)
      assert.equal(output.status, 'active')
    })

    test('rejects invalid const value', () => {
      const constSchema = Type.Object({
        status: Type.Literal('active')
      })
      const result = generatePrepare(constSchema, options)
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { status: 'unknown' })
      assert.equal(output, undefined)
    })
  })

  describe('refusals with exact reason strings', () => {
    test('unsupported keyword Union', () => {
      const schema = Type.Union([Type.String(), Type.Integer()])
      const result = generatePrepare(schema, { coerce: false as const })
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'unsupported keyword "union"')
    })

    test('unsupported keyword Array', () => {
      const schema = Type.Array(Type.String())
      const result = generatePrepare(schema, { coerce: false as const })
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'unsupported keyword "array"')
    })

    test('unsupported property name constructor', () => {
      // TypeBox preserves 'constructor' but strips '__proto__'
      const schema = Type.Object({ constructor: Type.String() })
      const result = generatePrepare(schema, { coerce: false as const })
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'unsupported property name "constructor"')
    })

    test('nested objects are allowed with coerce:true but nested leaves do not coerce', () => {
      const schema = Type.Object({ nested: Type.Object({ a: Type.Integer() }) })
      const result = generatePrepare(schema, { coerce: true as const })
      assert.equal(result.ok, true)
      const output1 = runPrepare(result.code, { nested: { a: '5' } })
      assert.equal(output1, undefined)
      const output2 = runPrepare(result.code, { nested: { a: 5 } })
      assert.ok(output2)
      assert.equal(record(output2.nested).a, 5)
    })

    test('two required integer leaves in one schema compile and run', () => {
      const schema = Type.Object({
        a: Type.Integer(),
        b: Type.Integer()
      })
      const result = generatePrepare(schema, { coerce: true as const })
      assert.equal(result.ok, true)
      // Generated code should not have duplicate 'const n' declarations
      const output = runPrepare(result.code, { a: '1', b: '2' })
      assert.ok(output)
      assert.equal(output.a, 1)
      assert.equal(output.b, 2)
    })

    test('two required number leaves in one schema compile and run', () => {
      const schema = Type.Object({
        a: Type.Number(),
        b: Type.Number()
      })
      const result = generatePrepare(schema, { coerce: true as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { a: '1.5', b: '2.5' })
      assert.ok(output)
      assert.equal(output.a, 1.5)
      assert.equal(output.b, 2.5)
    })

    test('root must be an object schema', () => {
      const schema = Type.String()
      const result = generatePrepare(schema, { coerce: false as const })
      assert.equal(result.ok, false)
      assert.equal(result.reason, 'root must be an object schema')
    })
  })

  describe('extra keywords are ignored', () => {
    test('minLength and format are ignored', () => {
      const schema = Type.Object({
        email: Type.String({ minLength: 5, format: 'email' })
      })
      const result = generatePrepare(schema, { coerce: false as const })
      assert.equal(result.ok, true)
      const output = runPrepare(result.code, { email: 'test@example.com' })
      assert.ok(output)
      assert.equal(output.email, 'test@example.com')
      assert.equal(Object.getPrototypeOf(output), Object.prototype)
    })
  })

  test('emitting the same schema twice gives the same source', () => {
    const schema = Type.Object({ tags: Type.Array(Type.String()), geo: Type.Object({ lat: Type.Number() }) })
    const first = generatePrepare(schema, { coerce: false })
    const second = generatePrepare(schema, { coerce: false })
    assert.equal(first.ok, true)
    assert.deepEqual(second, first)
  })
})
