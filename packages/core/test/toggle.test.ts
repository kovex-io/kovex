import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { resolveToggle, ToggleValue } from '../src/support/runtime/toggle.ts'

describe('resolveToggle precedence: cli, then environment, then option, then fallback', () => {
  const table: Array<{ cli?: boolean; env?: string; option?: boolean; fallback: boolean; expected: boolean; why: string }> = [
    { cli: true, env: ToggleValue.Off, option: false, fallback: false, expected: true, why: 'cli beats env' },
    { cli: false, env: ToggleValue.On, option: true, fallback: true, expected: false, why: 'cli beats env and option' },
    { env: ToggleValue.On, option: false, fallback: false, expected: true, why: 'env beats option' },
    { env: ToggleValue.Off, option: true, fallback: true, expected: false, why: 'env beats option and fallback' },
    { env: 'maybe', option: true, fallback: false, expected: true, why: 'an unknown env value is ignored' },
    { env: 'maybe', option: undefined, fallback: true, expected: true, why: 'an unknown env value falls to the fallback' },
    { option: false, fallback: true, expected: false, why: 'option beats fallback' },
    { fallback: true, expected: true, why: 'the fallback applies when nothing is set' }
  ]

  for (const row of table) {
    test(`${row.why}`, () => {
      assert.equal(resolveToggle({ cli: row.cli, env: row.env, option: row.option, fallback: row.fallback }), row.expected)
    })
  }
})
