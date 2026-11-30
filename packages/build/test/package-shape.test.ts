import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const MANIFEST_URL = new URL('../package.json', import.meta.url)
const PEER_TYPESCRIPT = 'typescript'
const TYPESCRIPT_RANGE = '>=5.8'

const CORE_NAME = '@kovex/core'
const WORKSPACE_RANGE = 'workspace:*'

interface PackageShape {
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  peerDependenciesMeta?: Record<string, { optional?: boolean }>
}

const manifest: PackageShape = JSON.parse(readFileSync(MANIFEST_URL, 'utf8'))

test('typescript is an optional peer dependency', () => {
  assert.equal(manifest.peerDependencies?.[PEER_TYPESCRIPT], TYPESCRIPT_RANGE)
  assert.deepEqual(manifest.peerDependenciesMeta, { [PEER_TYPESCRIPT]: { optional: true } })
})

test('@kovex/build declares @kovex/core as a peer dependency at the packed version', () => {
  assert.equal(manifest.peerDependencies?.[CORE_NAME], WORKSPACE_RANGE)
  assert.equal(manifest.devDependencies?.[CORE_NAME], WORKSPACE_RANGE)
  assert.equal(manifest.dependencies?.[CORE_NAME], undefined)
})
