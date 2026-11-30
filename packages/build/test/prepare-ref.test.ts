import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { generatePrepare } from '../src/validators/prepare.ts'
import { MAX_PREPARE_NODES, RefMessage } from '../src/validators/refs.ts'
import { runPrepare } from './helpers/run-prepare.ts'
import { record } from '../../../test-support/values.ts'


describe('shared $ref definitions on the fast path', () => {
  const schema = Type.Unsafe({
    type: 'object',
    properties: {
      billing: { $ref: '#/$defs/Address' },
      shipping: { $ref: '#/$defs/Address' }
    },
    required: ['billing', 'shipping'],
    $defs: {
      Address: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city']
      }
    }
  })

  test('valid ref objects pass through', () => {
    const result = generatePrepare(schema, { coerce: false })
    assert.equal(result.ok, true)
    const output = runPrepare(result.ok ? result.code : '', {
      billing: { city: 'London' },
      shipping: { city: 'Paris' }
    })
    assert.equal(record(output?.billing).city, 'London')
    assert.equal(record(output?.shipping).city, 'Paris')
  })

  test('invalid ref object property fails', () => {
    const result = generatePrepare(schema, { coerce: false })
    assert.equal(result.ok, true)
    const output = runPrepare(result.ok ? result.code : '', {
      billing: { city: 123 },
      shipping: { city: 'Paris' }
    })
    assert.equal(output, undefined)
  })
})

describe('ref resolution refuses cycles and non-local pointers', () => {
  const RECURSIVE_NODE = Type.Unsafe({
    $ref: '#/$defs/Node',
    $defs: { Node: { type: 'object', properties: { child: { $ref: '#/$defs/Node' } } } }
  })

  test('a self-recursive schema falls back with a cyclic reason, and does not throw', () => {
    const result = generatePrepare(RECURSIVE_NODE, { coerce: false })
    assert.equal(result.ok, false)
    assert.match(result.ok ? '' : result.reason, /cyclic/)
  })

  test('mutual recursion A to B to A falls back with a cyclic reason', () => {
    const mutual = Type.Unsafe({
      type: 'object',
      properties: { a: { $ref: '#/$defs/A' } },
      $defs: {
        A: { type: 'object', properties: { b: { $ref: '#/$defs/B' } } },
        B: { type: 'object', properties: { a: { $ref: '#/$defs/A' } } }
      }
    })
    const result = generatePrepare(mutual, { coerce: false })
    assert.equal(result.ok, false)
    assert.match(result.ok ? '' : result.reason, /cyclic/)
  })

  test('the same definition used twice (not recursion) is accepted', () => {
    const shared = Type.Unsafe({
      type: 'object',
      properties: { a: { $ref: '#/$defs/Address' }, b: { $ref: '#/$defs/Address' } },
      $defs: { Address: { type: 'object', properties: { city: { type: 'string' } } } }
    })
    assert.equal(generatePrepare(shared, { coerce: false }).ok, true)
  })

  test('a pointer into properties is refused, not resolved against $defs', () => {
    const misdirected = Type.Unsafe({
      type: 'object',
      properties: { a: { $ref: '#/properties/x' }, x: { type: 'string' } },
      $defs: { x: { type: 'object', properties: { n: { type: 'integer' } } } }
    })
    const result = generatePrepare(misdirected, { coerce: false })
    assert.equal(result.ok, false)
    assert.match(result.ok ? '' : result.reason, /non-local|unsupported/)
  })

  test('the #/definitions/Name form resolves like #/$defs/Name', () => {
    const legacy = Type.Unsafe({
      type: 'object',
      properties: { a: { $ref: '#/definitions/Addr' } },
      definitions: { Addr: { type: 'object', properties: { city: { type: 'string' } } } }
    })
    assert.equal(generatePrepare(legacy, { coerce: false }).ok, true)
  })

  test('an unresolved ref falls back with its text in the reason', () => {
    const missing = Type.Unsafe({
      type: 'object',
      properties: { a: { $ref: '#/$defs/Missing' } }
    })
    const result = generatePrepare(missing, { coerce: false })
    assert.equal(result.ok, false)
    assert.match(result.ok ? '' : result.reason, /Missing/)
  })

  test('a pointer with ~1 in a key resolves to the right definition', () => {
    const escaped = Type.Unsafe({
      type: 'object',
      properties: { a: { $ref: '#/$defs/a~1b' } },
      $defs: { 'a/b': { type: 'object', properties: { ok: { type: 'boolean' } } } }
    })
    assert.equal(generatePrepare(escaped, { coerce: false }).ok, true)
  })

  test('a ref chain longer than the depth limit is refused', () => {
    const defs: Record<string, unknown> = {}
    for (let i = 0; i < 40; i++) defs[`D${i}`] = { $ref: `#/$defs/D${i + 1}` }
    defs.D40 = { type: 'object', properties: { leaf: { type: 'string' } } }
    const chain = Type.Unsafe({ type: 'object', properties: { a: { $ref: '#/$defs/D0' } }, $defs: defs })
    const result = generatePrepare(chain, { coerce: false })
    assert.equal(result.ok, false)
    assert.match(result.ok ? '' : result.reason, /too deep/)
  })
})

describe('shared references cannot expand the generated code without bound', () => {
  // Each definition refers twice to the next, so the expansion doubles at every level.
  const DOUBLING_DEPTH = 13

  test('a reference graph that would expand to thousands of nodes is refused, with a reason', () => {
    const defs: Record<string, unknown> = {}
    for (let i = 0; i < DOUBLING_DEPTH; i++) {
      const next = i + 1 < DOUBLING_DEPTH ? { $ref: `#/$defs/N${i + 1}` } : { type: 'string' }
      defs[`N${i}`] = { type: 'object', properties: { a: next, b: next } }
    }
    const graph = Type.Unsafe({ type: 'object', properties: { root: { $ref: '#/$defs/N0' } }, $defs: defs })
    const result = generatePrepare(graph, { coerce: false })
    assert.equal(result.ok, false)
    assert.equal(result.ok ? '' : result.reason, RefMessage.tooLarge(MAX_PREPARE_NODES))
  })
})
