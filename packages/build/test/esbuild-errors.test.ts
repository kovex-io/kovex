import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { transformSync } from 'esbuild'
import { describeEsbuildErrors } from '../src/esbuild-errors.ts'

function failure(errors: readonly Record<string, unknown>[]): Error {
  return Object.assign(new Error('Build failed'), { errors })
}

describe('describeEsbuildErrors', () => {
  test('messages are formatted with their location, the column counted from 1 as editors do', () => {
    const error = failure([{ text: 'Unexpected "}"', location: { file: 'a.ts', line: 3, column: 7 } }])
    assert.equal(describeEsbuildErrors(error), 'a.ts:3:8: Unexpected "}"')
  })

  test('a message without a location is its text', () => {
    assert.equal(describeEsbuildErrors(failure([{ text: 'No loader', location: null }])), 'No loader')
  })

  test('several messages are one line each', () => {
    const error = failure([{ text: 'first', location: { file: 'a.ts', line: 1, column: 0 } }, { text: 'second' }])
    assert.equal(describeEsbuildErrors(error), 'a.ts:1:1: first\nsecond')
  })

  test('a non-esbuild error is not described', () => {
    assert.equal(describeEsbuildErrors(new Error('boom')), undefined)
    assert.equal(describeEsbuildErrors('boom'), undefined)
    assert.equal(describeEsbuildErrors(failure([{ notText: true }])), undefined)
  })

  test('a real esbuild failure is described with its file and line', () => {
    try {
      transformSync('const x = \n', { loader: 'ts', sourcefile: 'broken.ts' })
      assert.fail('the transform should have failed')
    } catch (error: unknown) {
      assert.match(describeEsbuildErrors(error) ?? '', /^broken\.ts:\d+:\d+: /)
    }
  })
})
