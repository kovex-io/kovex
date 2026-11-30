import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { importSpecifiers } from '../../../test-support/guards/imports.ts'
import { REPOSITORY_CONDITION } from '../../../scripts/release/pack-contents.ts'
import { record, text } from '../../../test-support/values.ts'

const PACKAGE_DIRECTORY = path.resolve(import.meta.dirname, '..')
const ROOT_DIRECTORY = path.resolve(PACKAGE_DIRECTORY, '../..')
const ROOT_INDEX = path.join(PACKAGE_DIRECTORY, 'src/index.ts')
const PACKAGE_NAME = '@kovex/core'
const ROOT_EXPORT = '.'
const SOURCE_PREFIX = './src/'
const DIST_PREFIX = './dist/'
const SOURCE_SUFFIX = '.ts'
const TYPES_SUFFIX = '.d.ts'
const COMPILED_SUFFIX = '.js'
const OUTSIDE_KERNEL = /^\.\/(server|testing|plugins)\//
const RELATIVE_PREFIX = './'
const SERVER_ENTRY = './server'
const readJson = (file: string): Record<string, unknown> => record(JSON.parse(readFileSync(file, 'utf8')))

const exportsOf = (): Record<string, Record<string, unknown>> =>
  Object.fromEntries(Object.entries(record(readJson(path.join(PACKAGE_DIRECTORY, 'package.json')).exports)).map(([key, value]) => [key, record(value)]))

const pathsOf = (): Record<string, unknown> =>
  record(record(readJson(path.join(ROOT_DIRECTORY, 'tsconfig.json')).compilerOptions).paths)

test('every entry in package.json exports has its source file, and its dist paths mirror the source path', () => {
  for (const [key, entry] of Object.entries(exportsOf())) {
    const source = text(entry[REPOSITORY_CONDITION])
    assert.ok(source.startsWith(SOURCE_PREFIX) && source.endsWith(SOURCE_SUFFIX), `${key}: source is ${source}`)
    assert.ok(existsSync(path.join(PACKAGE_DIRECTORY, source)), `${key}: ${source} exists`)
    const stem = source.slice(SOURCE_PREFIX.length, -SOURCE_SUFFIX.length)
    assert.equal(entry.import, `${DIST_PREFIX}${stem}${COMPILED_SUFFIX}`, `${key}: import path`)
    assert.equal(entry.types, `${DIST_PREFIX}${stem}${TYPES_SUFFIX}`, `${key}: types path`)
  }
})

test('tsconfig paths name exactly the entries of package.json exports', () => {
  const expected = Object.entries(exportsOf()).map(([key, entry]) => [
    key === ROOT_EXPORT ? PACKAGE_NAME : `${PACKAGE_NAME}/${key.slice(RELATIVE_PREFIX.length)}`,
    [`./packages/core/${text(entry[REPOSITORY_CONDITION]).slice(RELATIVE_PREFIX.length)}`]
  ])
  assert.deepEqual(Object.entries(pathsOf()).sort(), expected.sort())
})

test('the root entry re-exports nothing from server/, testing/ or plugins/', () => {
  const specifiers = importSpecifiers(readFileSync(ROOT_INDEX, 'utf8'), ROOT_INDEX)
  assert.deepEqual(specifiers.filter((specifier) => OUTSIDE_KERNEL.test(specifier)), [])
})

test('the own HTTP server is an entry point of its own', () => {
  const serverEntry = exportsOf()[SERVER_ENTRY]
  assert.equal(text(serverEntry?.[REPOSITORY_CONDITION]), `${SOURCE_PREFIX}server/index.ts`)
})
