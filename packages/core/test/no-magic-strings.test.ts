import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { HttpHeader, HeaderValue } from '../src/support/http/http-header.ts'
import { MediaType, ContentType } from '../src/support/http/media-type.ts'
import { present } from '../../../test-support/values.ts'

const SRC = path.resolve(import.meta.dirname, '../src')
const DEFINITIONS = new Set(['support/http/http-method.ts', 'support/http/http-header.ts', 'support/http/media-type.ts'])

// `close` is also a socket event name, so it is not policed.
const { Close: _close, ...policedValues } = HeaderValue
const BANNED = new Set<string>([
  ...Object.values(HttpMethod), ...Object.values(HttpHeader), ...Object.values(policedValues),
  ...Object.values(MediaType), ...Object.values(ContentType)
])

const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1')

test('source code uses the shared constants instead of repeating HTTP strings', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'))
  const offenders: string[] = []
  for (const rel of files) {
    if (DEFINITIONS.has(rel.split(path.sep).join('/'))) continue
    const text = stripComments(readFileSync(path.join(SRC, rel), 'utf8'))
    for (const m of text.matchAll(/(['"`])((?:(?!\1)[^\\\n])*)\1/g)) {
      if (BANNED.has(present(m[2]))) offenders.push(`${rel}: ${m[0]}`)
    }
  }
  assert.deepEqual(offenders, [])
})
