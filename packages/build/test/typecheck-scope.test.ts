import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const TSCONFIG = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))

test('tsconfig include covers scripts and test-support', () => {
  const config: unknown = JSON.parse(readFileSync(TSCONFIG, 'utf8'))
  const include = typeof config === 'object' && config !== null && 'include' in config && Array.isArray(config.include) ? config.include : []
  assert.ok(include.includes('scripts'), `include is ${JSON.stringify(include)}`)
  assert.ok(include.includes('test-support'), `include is ${JSON.stringify(include)}`)
})
