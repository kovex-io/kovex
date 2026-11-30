import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { parsePortOption } from '../src/cli-flags.ts'
import { UsageError } from '../src/errors.ts'

const REJECTED_PORTS = ['', ' ', '0x10', '3000abc', '70000', '-1', '1e3', '3000.5', '+80', ' 80', '123456'] as const

describe('parsePortOption', () => {
  for (const text of REJECTED_PORTS) {
    test(`--port ${JSON.stringify(text)} is a usage error`, () => {
      assert.throws(() => parsePortOption(text), (error: unknown) => {
        assert.ok(error instanceof UsageError)
        assert.equal(error.message, `invalid --port value "${text}"`)
        return true
      })
    })
  }

  test('--port 08080 is 8080', () => {
    assert.equal(parsePortOption('08080'), 8080)
  })

  test('--port 0 is allowed', () => {
    assert.equal(parsePortOption('0'), 0)
  })

  test('--port 65535 is the highest port', () => {
    assert.equal(parsePortOption('65535'), 65535)
  })
})
