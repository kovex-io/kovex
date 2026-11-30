import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bundleEntry, type BundleResult } from '../src/bundle.ts'
import { REPO_ROOT } from './helpers/dev-fixture.ts'
import { BUNDLE_GZIP_CEILING_BYTES } from './helpers/bundle-ceiling.ts'

// The basic example starts a server when it is imported, so it is bundled as a module rather than built.
const BASIC_EXAMPLE_ENTRY = join(REPO_ROOT, 'examples/basic/main.ts')
const BASIC_EXAMPLE_DIR = join(REPO_ROOT, 'examples/basic')
const SERVER_FILE = 'server.mjs'
const MINIFY = true
// The ceiling is kept within this share of the measurement, so a shrink is noticed before the slack is spent.
const CEILING_SLACK_SHARE = 0.8
const CORE_MANIFEST_URL = new URL('../../core/package.json', import.meta.url)
const BUILD_MANIFEST_URL = new URL('../package.json', import.meta.url)
const CORE_DEPENDENCIES = ['typebox']
const BUILD_DEPENDENCIES = ['esbuild']

interface PackageManifest {
  dependencies?: Record<string, string>
}

const coreManifest: PackageManifest = JSON.parse(readFileSync(CORE_MANIFEST_URL, 'utf8'))
const buildManifest: PackageManifest = JSON.parse(readFileSync(BUILD_MANIFEST_URL, 'utf8'))

describe('bundle size', () => {
  let outDir: string
  let bundled: BundleResult

  before(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'kovex-bundle-size-'))
    bundled = await bundleEntry({
      entrySource: `import ${JSON.stringify(BASIC_EXAMPLE_ENTRY)}`,
      resolveDir: BASIC_EXAMPLE_DIR,
      outfile: join(outDir, SERVER_FILE),
      minify: MINIFY
    })
  })

  after(() => {
    rmSync(outDir, { recursive: true, force: true })
  })

  test('the built basic example stays under the gzip ceiling', () => {
    const gzipBytes = bundled.gzipBytes
    assert.ok(gzipBytes <= BUNDLE_GZIP_CEILING_BYTES, `gzip size ${gzipBytes} is above ${BUNDLE_GZIP_CEILING_BYTES}`)
  })

  test('the ceiling is not loose', () => {
    const gzipBytes = bundled.gzipBytes
    assert.ok(gzipBytes >= BUNDLE_GZIP_CEILING_BYTES * CEILING_SLACK_SHARE, 'the bundle shrank: lower the ceiling so the gain is kept')
  })

  test('@kovex/core has exactly its declared runtime dependencies', () => {
    assert.deepEqual(Object.keys(coreManifest.dependencies ?? {}).sort(), CORE_DEPENDENCIES)
  })

  test('@kovex/build has exactly its declared runtime dependencies', () => {
    assert.deepEqual(Object.keys(buildManifest.dependencies ?? {}).sort(), BUILD_DEPENDENCIES)
  })
})
