import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { REPOSITORY_CONDITION } from '../../../scripts/release/pack-contents.ts'
import { generateEntry } from '../src/entry.ts'
import { DEFAULT_PORT } from '../src/port.ts'

const FIXTURE_APP = fileURLToPath(new URL('./fixtures/app.ts', import.meta.url))
const ENTRY_FILE = 'entry.mts'
const RUN_TIMEOUT_MS = 20000

// Runs the generated entry for the fixture app as its own process, the way a built server starts.
function runGeneratedEntry(port: string): { status: number | null; stderr: string } {
  const dir = mkdtempSync(join(tmpdir(), 'kovex-entry-'))
  try {
    const file = join(dir, ENTRY_FILE)
    writeFileSync(file, generateEntry({ appModule: FIXTURE_APP }))
    const run = spawnSync(process.execPath, ['--import', 'tsx', `--conditions=${REPOSITORY_CONDITION}`, file], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, PORT: port },
      encoding: 'utf8',
      timeout: RUN_TIMEOUT_MS
    })
    return { status: run.status, stderr: run.stderr }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

describe('generateEntry', () => {
  test('imports the app by absolute path as a JSON string literal', () => {
    const entry = generateEntry({ appModule: '/x/app.ts' })
    assert.ok(entry.includes('import app from "/x/app.ts"'))
  })

  test('escapes paths with spaces, quotes and backslashes', () => {
    const cases = [
      '/tmp/my "app"/a b.ts',
      'C:\\app\\a.ts'
    ]

    for (const path of cases) {
      const entry = generateEntry({ appModule: path })
      const importLine = entry.split('\n').find(line => line.startsWith('import app from '))
      assert.ok(importLine, `import line not found for ${path}`)
      const parsed = JSON.parse(importLine.slice('import app from '.length))
      assert.equal(parsed, path)
    }
  })

  test('reads PORT and HOST from the environment and logs the bound port', () => {
    const entry = generateEntry({ appModule: '/x/app.ts' })
    assert.ok(entry.includes('process.env.PORT'))
    assert.ok(entry.includes('process.env.HOST'))
    assert.ok(entry.includes("app.log.info('listening', { port: addr.port })"))
  })

  test('with artifactsModule the output contains app.useArtifacts and JSON-escaped import', () => {
    const entry = generateEntry({ appModule: '/x/app.ts', artifactsModule: '/out/artifacts.mjs' })
    assert.ok(entry.includes('import artifacts from "/out/artifacts.mjs"'))
    assert.ok(entry.includes("app.useArtifacts(artifacts, { strict: true })"))
  })

  test('without artifactsModule the output has neither import nor useArtifacts', () => {
    const entry = generateEntry({ appModule: '/x/app.ts' })
    assert.ok(!entry.includes('useArtifacts'))
    assert.ok(!entry.match(/import artifacts from/))
  })

  test('the generated entry rejects an invalid PORT', () => {
    const run = runGeneratedEntry('abc')
    assert.notEqual(run.status, 0)
    assert.ok(run.stderr.includes('Invalid PORT: "abc"'), run.stderr)
  })

  test('the generated entry rejects a PORT above the valid range', () => {
    const run = runGeneratedEntry('70000')
    assert.notEqual(run.status, 0)
    assert.ok(run.stderr.includes('Invalid PORT: "70000"'), run.stderr)
  })

  test('the generated entry uses the default port when PORT is unset', () => {
    const entry = generateEntry({ appModule: '/x/app.ts' })
    assert.ok(entry.includes(`process.env.PORT ?? ${JSON.stringify(String(DEFAULT_PORT))}`), entry)
  })
})
