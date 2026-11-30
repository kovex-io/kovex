import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { isRecord } from '../../../test-support/values.ts'

const PACKAGE_JSON = new URL('../package.json', import.meta.url)
const BUILD_PACKAGE_JSON = new URL('../../build/package.json', import.meta.url)
const DIST_PREFIX = './dist/'
const REQUIRED_NODE = '>=22.18'
const LICENSE_NAME = 'MIT'

interface PackageManifest {
  name: string
  private?: boolean
  license?: string
  types?: string
  engines?: { node?: string }
  files?: string[]
  exports?: { '.'?: { import?: string; types?: string } | string }
  bin?: Record<string, string>
}

const NOT_A_MANIFEST = 'is not a package manifest with a name'

const isManifest = (value: unknown): value is PackageManifest => isRecord(value) && typeof value.name === 'string'

function readManifest(url: URL): PackageManifest {
  const manifest: unknown = JSON.parse(readFileSync(fileURLToPath(url), 'utf8'))
  if (!isManifest(manifest)) assert.fail(`${url.pathname} ${NOT_A_MANIFEST}`)
  return manifest
}

for (const [label, url] of [['@kovex/core', PACKAGE_JSON], ['@kovex/build', BUILD_PACKAGE_JSON]] as const) {
  test(`${label} is publishable: not private, MIT, Node floor, shipped from dist`, () => {
    const manifest = readManifest(url)
    assert.equal(manifest.private, undefined)
    assert.equal(manifest.license, LICENSE_NAME)
    assert.equal(manifest.engines?.node, REQUIRED_NODE)
    assert.ok(manifest.files?.includes('dist'), 'files lists dist')
    const main = manifest.exports?.['.']
    const importPath = typeof main === 'string' ? main : main?.import
    assert.ok(importPath?.startsWith(DIST_PREFIX), `exports["."] points into dist, got ${String(importPath)}`)
    assert.ok(manifest.types?.startsWith(DIST_PREFIX), 'types points into dist')
  })
}

test('@kovex/build exposes the kovex command', () => {
  const bin = readManifest(BUILD_PACKAGE_JSON).bin
  assert.equal(bin?.kovex, './dist/cli.js')
})

const ROOT_LICENSE = new URL('../../../LICENSE', import.meta.url)
const CLI_SOURCE = new URL('../../build/src/cli.ts', import.meta.url)
const NODE_SHEBANG = '#!/usr/bin/env node\n'
const read = (url: URL): string => readFileSync(fileURLToPath(url), 'utf8')

const PUBLISHED = [
  { label: '@kovex/core', dir: new URL('../', import.meta.url), install: 'pnpm add @kovex/core' },
  { label: '@kovex/build', dir: new URL('../../build/', import.meta.url), install: 'pnpm add -D @kovex/build' }
] as const

for (const { label, dir, install } of PUBLISHED) {
  test(`${label} LICENSE is identical to the root LICENSE`, () => {
    assert.equal(read(new URL('LICENSE', dir)), read(ROOT_LICENSE))
  })

  test(`${label} has a README with an install line`, () => {
    assert.ok(read(new URL('README.md', dir)).includes(install), `README names "${install}"`)
  })
}

test('the kovex CLI source starts with a node shebang', () => {
  assert.ok(read(CLI_SOURCE).startsWith(NODE_SHEBANG))
})
