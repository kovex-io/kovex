import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { findMagicNumbers, stringLiteralContents } from '../../../test-support/guards/magic-scan.ts'

const SRC = path.resolve(import.meta.dirname, '../src')

const DEFINITION_FILES = new Set([
  'support/http/status.ts', 'support/text/char-code.ts', 'support/text/units.ts', 'http/defaults.ts', 'support/logging/ansi.ts'
])
const REPEATED_STRING_MIN_LENGTH = 12
const REPEATED_STRING_MAX_USES = 2

const sourceFiles = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((file) => file.endsWith('.ts'))
  .map((file) => file.split(path.sep).join('/'))

const read = (file: string) => readFileSync(path.join(SRC, file), 'utf8')

test('numeric literals other than 0 and 1 only appear in bare named constants or definition files', () => {
  const offenders = sourceFiles
    .filter((file) => !DEFINITION_FILES.has(file))
    .flatMap((file) => findMagicNumbers(read(file)).map((offender) => `${file}: ${offender}`))
  assert.deepEqual(offenders, [])
})

test('long string literals are not repeated three or more times outside support/', () => {
  const usedIn = new Map<string, string[]>()
  for (const file of sourceFiles.filter((f) => !f.startsWith('support/'))) {
    for (const content of stringLiteralContents(read(file))) {
      if (content.length >= REPEATED_STRING_MIN_LENGTH) usedIn.set(content, [...(usedIn.get(content) ?? []), file])
    }
  }
  const repeated = [...usedIn]
    .filter(([, files]) => files.length > REPEATED_STRING_MAX_USES)
    .map(([text, files]) => `${JSON.stringify(text)} x${files.length} in ${[...new Set(files)].join(', ')}`)
  assert.deepEqual(repeated, [])
})
