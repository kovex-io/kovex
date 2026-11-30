import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { REPOSITORY_CONDITION } from '../../../scripts/release/pack-contents.ts'
import { record, text } from '../../../test-support/values.ts'

const PACKAGE_DIRECTORY = path.resolve(import.meta.dirname, '..')
const ROOT_DIRECTORY = path.resolve(PACKAGE_DIRECTORY, '../..')
const PACKAGE_NAME = '@kovex/core'
const ROOT_EXPORT = '.'
const MARKDOWN_SUFFIX = '.md'
const FENCE_OPEN = /^```ts\s*$/
const FENCE_CLOSE = /^```\s*$/
const IMPORT_FROM_ENTRY = /import\s+(?!type\b)\{([^}]*)\}\s+from\s+'(@kovex\/core[^']*)'/g
const TYPE_MEMBER = /^type\s/
const ALIAS_SEPARATOR = /\s+as\s+/
const LINE_BREAK = '\n'
const MEMBER_SEPARATOR = ','

const documents = (): string[] => [
  path.join(ROOT_DIRECTORY, 'README.md'),
  ...readdirSync(path.join(ROOT_DIRECTORY, 'docs')).filter((name) => name.endsWith(MARKDOWN_SUFFIX)).map((name) => path.join(ROOT_DIRECTORY, 'docs', name)),
  ...readdirSync(path.join(ROOT_DIRECTORY, 'packages')).map((name) => path.join(ROOT_DIRECTORY, 'packages', name, 'README.md'))
].filter((file) => readdirSync(path.dirname(file)).includes(path.basename(file)))

const tsBlocks = (markdown: string): string[] => {
  const blocks: string[] = []
  let current: string[] | undefined
  for (const line of markdown.split(LINE_BREAK)) {
    if (current === undefined) {
      if (FENCE_OPEN.test(line)) current = []
    } else if (FENCE_CLOSE.test(line)) {
      blocks.push(current.join(LINE_BREAK))
      current = undefined
    } else current.push(line)
  }
  return blocks
}

const manifestExports = record(record(JSON.parse(readFileSync(path.join(PACKAGE_DIRECTORY, 'package.json'), 'utf8'))).exports)

const entryKeyOf = (specifier: string): string =>
  specifier === PACKAGE_NAME ? ROOT_EXPORT : `./${specifier.slice(PACKAGE_NAME.length + 1)}`

const valueNames = (members: string): string[] =>
  members.split(MEMBER_SEPARATOR).map((member) => member.trim()).filter((member) => member !== '' && !TYPE_MEMBER.test(member))
    .map((member) => text(member.split(ALIAS_SEPARATOR)[0]))

test('every name a document imports from a Kovex entry point is exported by it', async () => {
  const missing: string[] = []
  for (const file of documents()) {
    for (const block of tsBlocks(readFileSync(file, 'utf8'))) {
      for (const match of block.matchAll(IMPORT_FROM_ENTRY)) {
        const entry = record(manifestExports[entryKeyOf(text(match[2]))])
        const sourceFile = text(entry[REPOSITORY_CONDITION])
        const mod: Record<string, unknown> = await import(path.join(PACKAGE_DIRECTORY, sourceFile))
        for (const name of valueNames(text(match[1]))) if (!(name in mod)) missing.push(`${path.relative(ROOT_DIRECTORY, file)}: ${name} from ${text(match[2])}`)
      }
    }
  }
  assert.deepEqual(missing, [])
})
