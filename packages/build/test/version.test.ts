import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { VERSION } from '../src/version.ts'

const MANIFEST_URL = new URL('../package.json', import.meta.url)

test('VERSION equals the version in package.json', () => {
  const manifest: { version?: string } = JSON.parse(readFileSync(MANIFEST_URL, 'utf8'))
  assert.equal(typeof manifest.version, 'string')
  assert.equal(VERSION, manifest.version)
})
