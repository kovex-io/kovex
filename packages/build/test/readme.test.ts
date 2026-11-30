import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CliOption, flag } from '../src/cli-flags.ts'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const README = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8')
const PERFORMANCE_HEADING = '## Performance'
const NEXT_HEADING = '\n## '
const RELATIVE_LINK = /\]\((?!https?:|#)([^)#]+)/g
const BACKTICKED_PATH = /`([\w.-]+\/[\w./-]*)`/g

function performanceSection(): string {
  const start = README.indexOf(PERFORMANCE_HEADING)
  assert.notEqual(start, -1, 'README has a Performance section')
  const end = README.indexOf(NEXT_HEADING, start + PERFORMANCE_HEADING.length)
  return README.slice(start, end === -1 ? undefined : end)
}

function pathsIn(section: string): string[] {
  const found = [...section.matchAll(RELATIVE_LINK), ...section.matchAll(BACKTICKED_PATH)]
  return found.map((match) => match[1] ?? '')
}

test('README does not say the benchmark harness is missing', () => {
  assert.doesNotMatch(README, /harness is not in this repository/)
  const paths = pathsIn(performanceSection())
  assert.ok(paths.length > 0, 'the Performance section points at files')
  assert.deepEqual(paths.filter((path) => !existsSync(join(REPO_ROOT, path))), [])
})

const ROADMAP_HEADING = '## Roadmap'
const COMMAND_LINE = /^(?:pnpm )?kovex (?:dev|build) .*$/gm
const FLAG_IN_COMMAND = /--[\w-]+/g
const ENTRY_IN_COMMAND = /^pnpm kovex dev (\S+)/gm

test('README roadmap does not list the benchmark harness, which exists', () => {
  const roadmap = README.slice(README.indexOf(ROADMAP_HEADING))
  assert.doesNotMatch(roadmap, /harness/)
})

test('every option a README command shows is an option of the CLI', () => {
  const known = new Set(Object.values(CliOption).map(flag))
  const shown = [...README.matchAll(COMMAND_LINE)].flatMap((line) => line[0].match(FLAG_IN_COMMAND) ?? [])
  assert.ok(shown.length > 0)
  assert.deepEqual(shown.filter((option) => !known.has(option)), [])
})

test('every entry file a README command runs exists', () => {
  const entries = [...README.matchAll(ENTRY_IN_COMMAND)].map((match) => match[1] ?? '')
  assert.ok(entries.length > 0)
  assert.deepEqual(entries.filter((entry) => !existsSync(join(REPO_ROOT, entry))), [])
})

const QUICK_START_HEADING = '## Quick start'
const EXPORTED_APP = /^export default app$/m
const LISTENS = /\.listen\(/

function sectionOf(heading: string): string {
  const start = README.indexOf(heading)
  assert.notEqual(start, -1, `README has a "${heading}" section`)
  const end = README.indexOf(NEXT_HEADING, start + heading.length)
  return README.slice(start, end === -1 ? undefined : end)
}

function firstCodeBlock(text: string, language: string): string {
  const match = new RegExp('```' + language + '\\n([\\s\\S]*?)```').exec(text)
  assert.ok(match, `a ${language} code block`)
  return match[1] ?? ''
}

test('the quick start entry exports the app and does not listen, as the CLI requires', () => {
  const entry = firstCodeBlock(sectionOf(QUICK_START_HEADING), 'ts')
  assert.match(entry, EXPORTED_APP)
  assert.doesNotMatch(entry, LISTENS)
})
