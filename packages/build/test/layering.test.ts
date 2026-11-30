import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { sourceFiles } from '../../../test-support/guards/files.ts'
import { importSpecifiers } from '../../../test-support/guards/imports.ts'

const CORE_SRC = join(import.meta.dirname, '..', '..', 'core', 'src')
// Build-time packages: the runtime must never load them.
const BUILD_ONLY_PACKAGES = ['@kovex/build', 'esbuild', 'tsx'] as const

function isBuildOnly(specifier: string): boolean {
  return BUILD_ONLY_PACKAGES.some((name) => specifier === name || specifier.startsWith(`${name}/`))
}

test('core does not import @kovex/build, esbuild or tsx', () => {
  const offenders = sourceFiles(CORE_SRC).flatMap((file) =>
    importSpecifiers(readFileSync(file, 'utf8'), file).filter(isBuildOnly).map((specifier) => `${relative(CORE_SRC, file)} imports ${specifier}`)
  )
  assert.deepEqual(offenders, [])
})
