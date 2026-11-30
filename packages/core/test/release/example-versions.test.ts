import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { manifestVersion, parseManifest, staleKovexPins, withKovexVersion, withTarballVersion, withVersionConstant } from '../../../../scripts/release/example-versions.ts'

const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const EXAMPLES = join(REPO_ROOT, 'examples')
const LOAD_APPS = join(REPO_ROOT, 'benchmarks/load')
const versionOf = (dir: string): string => manifestVersion(parseManifest(readFileSync(join(REPO_ROOT, dir, 'package.json'), 'utf8')))

const MANIFEST = {
  name: 'x',
  dependencies: { '@kovex/core': '0.0.0', typebox: '^1.4.6' },
  devDependencies: { '@kovex/build': '0.0.0', esbuild: '0.28.2' }
}

test('withKovexVersion rewrites @kovex pins and nothing else', () => {
  assert.deepEqual(withKovexVersion(MANIFEST, '0.1.0'), {
    name: 'x',
    dependencies: { '@kovex/core': '0.1.0', typebox: '^1.4.6' },
    devDependencies: { '@kovex/build': '0.1.0', esbuild: '0.28.2' }
  })
})

test('withKovexVersion leaves a manifest without dependency maps as it is', () => {
  assert.deepEqual(withKovexVersion({ name: 'x' }, '0.1.0'), { name: 'x' })
})

test('staleKovexPins names each pin that is not the given version', () => {
  assert.deepEqual(staleKovexPins(MANIFEST, '0.0.0'), [])
  assert.deepEqual(staleKovexPins(MANIFEST, '0.1.0'), ['@kovex/core is pinned to 0.0.0, expected 0.1.0', '@kovex/build is pinned to 0.0.0, expected 0.1.0'])
})

test('parseManifest refuses JSON that is not an object', () => {
  assert.throws(() => parseManifest('[]'), /package\.json must be a JSON object/)
})

test('@kovex/core and @kovex/build carry one version', () => {
  assert.equal(versionOf('packages/build'), versionOf('packages/core'))
})

test("an example pins the packages' current version", () => {
  const version = versionOf('packages/core')
  const manifests = readdirSync(EXAMPLES).map((name) => join(EXAMPLES, name, 'package.json')).filter((path) => existsSync(path))
  assert.ok(manifests.length > 0, 'at least one example has a package.json')
  for (const path of manifests) assert.deepEqual(staleKovexPins(parseManifest(readFileSync(path, 'utf8')), version), [], path)
})

const VERSION_SOURCE = "// Kept in step with packages/core/package.json; a test fails if they drift.\nexport const KOVEX_VERSION = '0.0.0'\n"

test('withVersionConstant moves KOVEX_VERSION and keeps the rest of the file', () => {
  assert.equal(withVersionConstant(VERSION_SOURCE, '0.1.0-dev-20261117093000'), VERSION_SOURCE.replace('0.0.0', '0.1.0-dev-20261117093000'))
})

test('withVersionConstant refuses a file without the constant', () => {
  assert.throws(() => withVersionConstant('export const OTHER = 1\n', '0.1.0'), /KOVEX_VERSION/)
})

test('the version constant file is one withVersionConstant can rewrite', () => {
  const source = readFileSync(new URL('../../src/support/runtime/version.ts', import.meta.url), 'utf8')
  assert.match(withVersionConstant(source, '9.9.9'), /KOVEX_VERSION = '9\.9\.9'/)
})

const TARBALL_MANIFEST = '{\n  "@kovex/core": "file:./kovex-core-0.0.0.tgz",\n  "@kovex/build": "file:./kovex-build-0.0.0.tgz",\n  "mysql2": "3.24.6"\n}\n'

test('withTarballVersion rewrites the packed tarball names and nothing else', () => {
  assert.equal(withTarballVersion(TARBALL_MANIFEST, '0.1.0-rc.1'), TARBALL_MANIFEST.replaceAll('0.0.0', '0.1.0-rc.1'))
})

test('a load-test app names the tarballs of the current version', () => {
  const version = versionOf('packages/core')
  const loadApps = readdirSync(LOAD_APPS).map((name) => join(LOAD_APPS, name, 'package.json')).filter((path) => existsSync(path))
  assert.ok(loadApps.length > 0, 'at least one load-test app has a package.json')
  for (const path of loadApps) {
    const text = readFileSync(path, 'utf8')
    assert.equal(withTarballVersion(text, version), text, `${path} names a tarball of another version`)
  }
})
