import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { importSpecifiers } from '../../../test-support/guards/imports.ts'
import { first } from '../../../test-support/values.ts'

const SRC = path.resolve(import.meta.dirname, '../src')

/** Which top-level folders each folder may import from (besides itself). */
const ALLOWED: Record<string, string[]> = {
  support: [],
  routing: ['support'],
  http: ['support'],
  server: ['support', 'http'],
  testing: ['support', 'http', 'context', 'app'],
  context: ['support', 'http', 'routing'],
  controllers: ['support', 'routing', 'context'],
  openapi: ['support', 'routing'],
  app: ['support', 'http', 'routing', 'context', 'controllers', 'openapi'],
  plugins: ['support', 'http', 'routing', 'context', 'controllers', 'app', 'openapi'],
  root: ['support', 'http', 'routing', 'context', 'controllers', 'app', 'plugins', 'openapi', 'server']
}

/** Which plugins (by folder name) each plugin may import. A plugin imports another only when it is listed here. */
const ALLOWED_PLUGIN_IMPORTS: Readonly<Record<string, readonly string[]>> = { forms: ['content-negotiation'], session: ['auth', 'cookies', 'forms'] }
const PLUGINS_FOLDER = 'plugins'
const ROOT_ENTRY_FILES = ['index.ts', 'internal.ts']

const folderOf = (file: string): string => {
  const rel = path.relative(SRC, file).split(path.sep)
  return rel.length === 1 ? (ROOT_ENTRY_FILES.includes(first(rel)) ? 'root' : '?') : first(rel)
}

const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => path.join(SRC, f))

test('every source file lives in a known layer folder', () => {
  const stray = files.filter((f) => !(folderOf(f) in ALLOWED) || folderOf(f) === '?')
  assert.deepEqual(stray.map((f) => path.relative(SRC, f)), [])
})

test('imports only point down the dependency direction', () => {
  const violations: string[] = []
  for (const file of files) {
    const from = folderOf(file)
    const allowed = ALLOWED[from]
    if (!allowed) continue
    const text = readFileSync(file, 'utf8')
    for (const specifier of importSpecifiers(text, file).filter((item) => item.startsWith('.'))) {
      const target = folderOf(path.resolve(path.dirname(file), specifier))
      if (target !== from && !allowed.includes(target)) {
        violations.push(`${path.relative(SRC, file)} imports ${specifier} (${from} -> ${target})`)
      }
    }
  }
  assert.deepEqual(violations, [])
})

const KERNEL_FOLDERS = ['http', 'app', 'context', 'routing']

test('the kernel does not import the own server', () => {
  const violations = files
    .filter((file) => KERNEL_FOLDERS.includes(folderOf(file)))
    .flatMap((file) => importSpecifiers(readFileSync(file, 'utf8'), file)
      .filter((specifier) => specifier.startsWith('.') && folderOf(path.resolve(path.dirname(file), specifier)) === 'server')
      .map((specifier) => `${path.relative(SRC, file)} imports ${specifier}`))
  assert.deepEqual(violations, [])
})

const pluginOf = (file: string): string | undefined => {
  const [folder, name] = path.relative(SRC, file).split(path.sep)
  return folder === PLUGINS_FOLDER ? name : undefined
}

test('a plugin imports another plugin only where ALLOWED_PLUGIN_IMPORTS lists it', () => {
  const violations: string[] = []
  for (const file of files) {
    const from = pluginOf(file)
    if (from === undefined) continue
    for (const specifier of importSpecifiers(readFileSync(file, 'utf8'), file).filter((item) => item.startsWith('.'))) {
      const target = pluginOf(path.resolve(path.dirname(file), specifier))
      if (target !== undefined && target !== from && !(ALLOWED_PLUGIN_IMPORTS[from] ?? []).includes(target)) {
        violations.push(`${path.relative(SRC, file)} imports ${specifier} (${from} -> ${target})`)
      }
    }
  }
  assert.deepEqual(violations, [])
})
