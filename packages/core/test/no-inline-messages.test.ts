import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { sourceFiles } from '../../../test-support/guards/files.ts'
import { parseSource } from '../../../test-support/guards/parse.ts'
import { findInlineThrowMessages } from '../../../test-support/guards/throw-message.ts'
import { duplicateConstants } from '../../../test-support/guards/duplicate-constants.ts'

const SRC = fileURLToPath(new URL('../src', import.meta.url))
const files = sourceFiles(SRC).map((file) => ({ file, text: readFileSync(file, 'utf8') }))

test('every thrown message comes from a catalogue', () => {
  const offenders = files.flatMap(({ file, text }) => findInlineThrowMessages(parseSource(file, text)).map((hit) => `${file}:${hit.line}`))
  assert.deepEqual(offenders, [])
})

test('every constant is declared once in the package', () => {
  const offenders = duplicateConstants(files).map((hit) => `${hit.name} in ${hit.files.join(', ')}`)
  assert.deepEqual(offenders, [])
})
