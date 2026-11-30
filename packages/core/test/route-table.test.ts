import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RouteTable } from '../src/routing/route-table.ts'
import { first } from '../../../test-support/values.ts'

test('add + find delegates to the router and uppercases methods', () => {
  const t = new RouteTable<string>()
  t.add('get', '/a/:id', 'A')
  const m = t.find('GET', '/a/7')
  assert.ok(m.kind === 'found')
  assert.equal(m.value, 'A')
  assert.equal(m.params.id, '7')
})

test('list() mirrors registrations in order with their meta', () => {
  const t = new RouteTable<string>()
  t.add('get', '/a', 'A', { summary: 'x' })
  t.add('POST', '/b', 'B')
  assert.deepEqual(t.list(), [
    { method: 'GET', pattern: '/a', meta: { summary: 'x' } },
    { method: 'POST', pattern: '/b', meta: {} }
  ])
})

test('list() returns copies, so callers cannot change registrations', () => {
  const t = new RouteTable<string>()
  t.add('GET', '/a', 'A')
  t.list().push({ method: 'X', pattern: '/x', meta: {} })
  first(t.list()).pattern = 'changed'
  assert.deepEqual(t.list().map((r) => r.pattern), ['/a'])
})

test('duplicate routes throw and are not listed', () => {
  const t = new RouteTable<string>()
  t.add('GET', '/a', 'A')
  assert.throws(() => t.add('GET', '/a', 'B'), /Duplicate route/)
  assert.equal(t.list().length, 1)
})
