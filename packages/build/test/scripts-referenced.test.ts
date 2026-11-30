import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { basename, join, relative, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../../..')
const SCRIPTS = 'scripts'
const WORKFLOWS = '.github/workflows'
const PACKAGES = 'packages'
const BENCHMARKS = 'benchmarks'
const PACKAGE_JSON = 'package.json'
const SKIPPED_DIRECTORIES: ReadonlySet<string> = new Set(['node_modules', 'results', 'dist'])
const SOURCE_FILE = /\.(ts|mjs)$/

function filesUnder(directory: string): string[] {
  const entries = readdirSync(join(ROOT, directory), { withFileTypes: true })
  return entries.flatMap((entry) => {
    if (SKIPPED_DIRECTORIES.has(entry.name)) return []
    const path = join(directory, entry.name)
    return entry.isDirectory() ? filesUnder(path) : [path]
  })
}

function packageDirectories(): string[] {
  return readdirSync(join(ROOT, PACKAGES)).map((name) => join(PACKAGES, name))
}

function referencingFiles(): string[] {
  const manifests = [PACKAGE_JSON, join(BENCHMARKS, PACKAGE_JSON), ...packageDirectories().map((directory) => join(directory, PACKAGE_JSON))]
  const workflows = filesUnder(WORKFLOWS)
  const sources = [...filesUnder(SCRIPTS), ...filesUnder(BENCHMARKS), ...packageDirectories().flatMap((directory) => filesUnder(join(directory, 'test')))]
  return [...manifests, ...workflows, ...sources.filter((file) => SOURCE_FILE.test(file))]
}

test('every file under scripts is used by a command, a workflow, a test or another script', () => {
  const referencing = referencingFiles().map((file) => ({ file, text: readFileSync(join(ROOT, file), 'utf8') }))
  const unreferenced = filesUnder(SCRIPTS).filter((candidate) => {
    const name = basename(candidate)
    return !referencing.some(({ file, text }) => file !== candidate && text.includes(name))
  })
  assert.deepEqual(unreferenced.map((file) => relative('.', file)), [])
})
