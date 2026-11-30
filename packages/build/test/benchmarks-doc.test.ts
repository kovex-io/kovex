import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { record } from '../../../test-support/values.ts'
import { BUNDLE_GZIP_CEILING_BYTES } from './helpers/bundle-ceiling.ts'
import { CRASH_RECOVERY_MS, INTERRUPT_BUDGET_MS, TYPE_ERROR_BUDGET_MS } from './helpers/dev-budgets.ts'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const doc = readFileSync(join(REPO_ROOT, 'docs/benchmarks.md'), 'utf8')
const rootScripts = record(record(JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'))).scripts)
const PNPM_BUILT_INS = ['install', 'build', 'test', 'typecheck'].filter((name) => !(name in rootScripts))
const RESULTS_FILE = /benchmarks\/results\/[\w.-]+\.json/g
const PNPM_COMMAND = /`pnpm ([\w:-]+)/g
const THROUGHPUT_HEADING = '## HTTP throughput'
const NEXT_HEADING = '\n## '
const SERVER_ROW = /^\| `([\w-]+)` \|/gm
const PRELIMINARY = /Status: preliminary/
const FOREIGN_SERVER = /nestjs|elysia/i

function throughputSection(): string {
  const start = doc.indexOf(THROUGHPUT_HEADING)
  assert.notEqual(start, -1, 'the document has an HTTP throughput section')
  const end = doc.indexOf(NEXT_HEADING, start + THROUGHPUT_HEADING.length)
  return doc.slice(start, end === -1 ? undefined : end)
}

test('every results file the document names exists', () => {
  const named = [...doc.matchAll(RESULTS_FILE)].map((match) => match[0])
  assert.ok(named.length > 0)
  for (const file of named) assert.ok(existsSync(join(REPO_ROOT, file)), `${file} is named and does not exist`)
})

test('every pnpm command the document names is a script', () => {
  const named = [...doc.matchAll(PNPM_COMMAND)].map((match) => match[1] ?? '')
  assert.ok(named.length > 0)
  for (const name of named) assert.ok(name in rootScripts || PNPM_BUILT_INS.includes(name), `pnpm ${name} is not a script`)
})

test('every server in the throughput table has a server file', () => {
  const servers = [...throughputSection().matchAll(SERVER_ROW)].map((match) => match[1] ?? '')
  assert.ok(servers.length > 0, 'the throughput table names servers in backticks')
  for (const server of servers) assert.ok(existsSync(join(REPO_ROOT, `benchmarks/servers/${server}.mjs`)), `${server} has no server file`)
})

test('the document does not name a server the harness does not have', () => {
  assert.doesNotMatch(doc, FOREIGN_SERVER)
})

test('the document does not call itself preliminary', () => {
  assert.doesNotMatch(doc, PRELIMINARY)
})

test('the bundle ceiling in the document is the one the test enforces', () => {
  assert.ok(doc.includes(String(BUNDLE_GZIP_CEILING_BYTES)))
})

test('the developer-loop budgets in the document are the ones the tests enforce', () => {
  for (const budget of [CRASH_RECOVERY_MS, INTERRUPT_BUDGET_MS, TYPE_ERROR_BUDGET_MS]) assert.ok(doc.includes(`${budget} ms`), `${budget} ms is not in the document`)
})

test('the dev e2e asserts only that the server recovers within CRASH_RECOVERY_TIMEOUT_MS', () => {
  const e2e = readFileSync(join(REPO_ROOT, 'packages/build/test/dev.e2e.test.ts'), 'utf8')
  assert.match(e2e, /waitForReply\(HELLO, SECOND_REPLY, CRASH_RECOVERY_TIMEOUT_MS\)/)
  assert.doesNotMatch(e2e, /\bCRASH_RECOVERY_MS\b/)
})
