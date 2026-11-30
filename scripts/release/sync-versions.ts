// Moves everything that repeats the packages' version to the current one: the @kovex pins of every example, the packed
// tarball names of the load-test apps and the KOVEX_VERSION constant. Runs after `changeset version`; tests fail when either is out of step.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { manifestVersion, parseManifest, withKovexVersion, withTarballVersion, withVersionConstant } from './example-versions.ts'
import { PACKAGE_DIRECTORIES, REPO_ROOT } from './tarballs.ts'

const CORE = join(REPO_ROOT, PACKAGE_DIRECTORIES['@kovex/core'])
const EXAMPLES = join(REPO_ROOT, 'examples')
const LOAD_APPS = join(REPO_ROOT, 'benchmarks/load')
const VERSION_CONSTANT_FILE = join(CORE, 'src/support/runtime/version.ts')
const MANIFEST = 'package.json'
const JSON_INDENT = 2

function syncExamples(version: string): void {
  const manifests = readdirSync(EXAMPLES).map((name) => join(EXAMPLES, name, MANIFEST)).filter((path) => existsSync(path))
  for (const path of manifests) {
    const updated = withKovexVersion(parseManifest(readFileSync(path, 'utf8')), version)
    writeFileSync(path, `${JSON.stringify(updated, null, JSON_INDENT)}\n`)
    console.log(`${path}: @kovex packages pinned to ${version}`)
  }
}

function syncLoadApps(version: string): void {
  const manifests = readdirSync(LOAD_APPS).map((name) => join(LOAD_APPS, name, MANIFEST)).filter((path) => existsSync(path))
  for (const path of manifests) {
    const text = readFileSync(path, 'utf8')
    const updated = withTarballVersion(text, version)
    if (updated === text) continue
    writeFileSync(path, updated)
    console.log(`${path}: packed tarballs named at ${version}`)
  }
}

function syncVersionConstant(version: string): void {
  writeFileSync(VERSION_CONSTANT_FILE, withVersionConstant(readFileSync(VERSION_CONSTANT_FILE, 'utf8'), version))
  console.log(`${VERSION_CONSTANT_FILE}: KOVEX_VERSION is ${version}`)
}

function main(): void {
  const version = manifestVersion(parseManifest(readFileSync(join(CORE, MANIFEST), 'utf8')))
  syncExamples(version)
  syncLoadApps(version)
  syncVersionConstant(version)
}

main()
