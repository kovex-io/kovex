import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { fillerIndexSource, fillerModuleSource, routesSource } from './helpers/dev-fixture.ts'

describe('dev fixture sources', () => {
  test('the filler index imports and sums every filler module', () => {
    const index = fillerIndexSource(3)
    assert.match(index, /from '\.\/m0\.ts'/)
    assert.match(index, /from '\.\/m2\.ts'/)
    assert.doesNotMatch(index, /m3\.ts/)
  })

  test('a filler module is about 2 KB', () => {
    const size = Buffer.byteLength(fillerModuleSource(7))
    assert.ok(size >= 2000 && size <= 2600, `size ${size}`)
  })

  test('the route module exposes a memory route that reports heap use', () => {
    const source = routesSource({ reply: 'v1' })
    assert.match(source, /@Get\('\/memory'\)/)
    assert.match(source, /heapUsedBytes/)
    assert.match(source, /globalThis\.gc\?\.\(\)/)
  })
})
