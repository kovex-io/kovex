import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { importSpecifiers } from '../../../test-support/guards/imports.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = join(__filename, '..')
const SRC_DIR = join(__dirname, '../src')

describe('Build package architecture', () => {
  function getSourceFiles(dir: string, prefix = ''): string[] {
    const files: string[] = []
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry)
      const stat = statSync(full)
      if (stat.isDirectory()) {
        files.push(...getSourceFiles(full, join(prefix, entry)))
      } else if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
        files.push(join(prefix, entry))
      }
    }
    return files
  }

  const ALLOWED_IMPORTS: Record<string, string[]> = {
    manifest: [],
    'load-app': ['dev/loader', 'dev/project-root'],
    'validators/leaves': [],
    'validators/refs': [],
    'validators/analyze': ['validators/leaves', 'validators/refs'],
    'validators/emit': ['validators/leaves'],
    'validators/prepare': ['validators/analyze', 'validators/emit'],
    artifacts: ['manifest', 'validators/prepare'],
    entry: ['port'],
    bundle: ['errors', 'esbuild-errors'],
    'esbuild-errors': [],
    build: ['load-app', 'manifest', 'artifacts', 'entry', 'bundle'],
    cli: ['build', 'commands/build-command', 'commands/command', 'commands/dev-command', 'commands/project-typecheck', 'commands/prompt', 'dev/constants', 'dev/port-availability', 'dev/ports', 'dev/system'],
    index: ['build', 'bundle', 'entry', 'load-app', 'manifest'],
    'exit-code': [],
    errors: [],
    'cli-flags': ['errors', 'port'],
    port: [],
    'commands/command': ['cli-flags', 'errors', 'exit-code', 'version'],
    version: [],
    'commands/prompt': [],
    'commands/project-typecheck': ['dev/constants', 'dev/project-root', 'dev/tsc-bin'],
    'dev/tsc-bin': ['dev/constants'],
    'commands/entry-path': ['errors'],
    'commands/build-command': ['build', 'cli-flags', 'commands/command', 'commands/entry-path', 'errors', 'exit-code'],
    'commands/dev-command': ['cli-flags', 'commands/command', 'commands/entry-path', 'commands/prompt', 'dev/constants', 'dev/port-availability', 'dev/ports', 'dev/supervisor', 'errors', 'exit-code', 'port'],
    'dev/port-availability': ['dev/constants', 'port'],
    'dev/constants': ['exit-code'],
    'dev/loader': ['dev/constants', 'esbuild-errors'],
    'dev/host': ['dev/ports', 'dev/reporter', 'errors'],
    'dev/classify': ['dev/constants', 'dev/ignored-path'],
    'dev/ignored-path': ['dev/constants'],
    'dev/watcher': ['dev/ignored-path', 'dev/ports'],
    'dev/reporter': ['dev/constants'],
    'dev/line-buffer': ['dev/constants'],
    'dev/terminate': ['dev/constants', 'dev/ports'],
    'dev/child-shutdown': ['dev/constants', 'dev/ports'],
    'dev/typecheck': ['dev/constants', 'dev/line-buffer', 'dev/ports', 'dev/terminate', 'dev/tsc-bin'],
    'dev/ports': [],
    'dev/supervisor': ['dev/ports', 'dev/constants', 'dev/line-buffer', 'dev/terminate'],
    'dev/dev-child': ['dev/host', 'dev/constants', 'dev/ports', 'dev/reporter', 'dev/typecheck', 'dev/watcher'],
    'dev/project-root': [],
    'dev/system': ['dev/ports'],
    'dev/compose': ['dev/classify', 'dev/constants', 'dev/dev-child', 'dev/host', 'dev/loader', 'dev/project-root', 'dev/reporter', 'dev/system', 'dev/typecheck', 'dev/watcher'],
    'dev/child-main': ['cli-flags', 'dev/child-shutdown', 'dev/compose', 'dev/constants', 'dev/startup-failure'],
    'dev/startup-failure': ['dev/constants', 'dev/host', 'dev/project-root'],
  }

  function getModuleName(file: string): string {
    return file.replace(/\.ts$/, '')
  }

  // Relative specifiers only: these are the edges between modules of this package.
  function findImports(content: string, file: string): string[] {
    return importSpecifiers(content, file).filter((specifier) => specifier.startsWith('.'))
  }

  function resolveImport(importerFile: string, importPath: string): string {
    const importerDir = join(SRC_DIR, importerFile).replace(/\/[^/]+\.ts$/, '')
    const resolved = join(importerDir, importPath)
    return relative(SRC_DIR, resolved).replace(/\.ts$/, '')
  }

  test('no module imports forbidden modules', () => {
    const sourceFiles = getSourceFiles(SRC_DIR)
    const errors: string[] = []

    for (const file of sourceFiles) {
      const content = readFileSync(join(SRC_DIR, file), 'utf8')
      const moduleName = getModuleName(file)
      const allowed = ALLOWED_IMPORTS[moduleName] || []
      const imports = findImports(content, file)

      for (const importPath of imports) {
        const resolved = resolveImport(file, importPath)
        const targetModule = resolved.replace(/\.ts$/, '')

        const isAllowed = allowed.some((a) => {
          const resolvedAllowed = a.replace(/\.ts$/, '')
          return targetModule === resolvedAllowed || targetModule.startsWith(resolvedAllowed + '/')
        })

        if (!isAllowed) {
          errors.push(`${file} imports forbidden module ${targetModule} (allowed: ${allowed.join(', ') || 'none'})`)
        }
      }
    }

    if (errors.length > 0) {
      assert.fail(errors.join('\n'))
    }
  })

  test('artifacts.ts does not import cli.ts', () => {
    const content = readFileSync(join(SRC_DIR, 'artifacts.ts'), 'utf8')
    assert.ok(!content.includes('cli'), 'artifacts.ts must not import cli.ts')
  })

  test('all src modules are accounted for in ALLOWED_IMPORTS', () => {
    const sourceFiles = getSourceFiles(SRC_DIR)
    const missing: string[] = []

    for (const file of sourceFiles) {
      const moduleName = getModuleName(file)
      if (!ALLOWED_IMPORTS[moduleName]) {
        missing.push(moduleName)
      }
    }

    if (missing.length > 0) {
      assert.fail(`Missing ALLOWED_IMPORTS entries for: ${missing.join(', ')}`)
    }
  })
})