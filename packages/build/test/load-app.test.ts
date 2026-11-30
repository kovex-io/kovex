import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { loadApp } from '../src/load-app.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const fixture = (name: string) => path.join(__dirname, 'fixtures', name)
const RUNNER = path.join(__dirname, 'helpers', 'load-app-runner.mjs')
const TRACE = path.join(__dirname, 'helpers', 'trace-resolved.mjs')
const RESOLVED_PREFIX = 'RESOLVED '
const TSX_PACKAGE = '/node_modules/tsx/'
const RUNNER_TIMEOUT_MS = 20000

describe('loadApp', () => {
  test('loads the default-exported app without starting it', async () => {
    const app = await loadApp(fixture('app.ts'))
    assert.equal(app.started, false)
    const routes = app.routes().map(r => `${r.method} ${r.pattern}`)
    assert.deepEqual(routes, ['GET /hello'])
    await app.close()
  })

  test('rejects a module without a default export', async () => {
    await assert.rejects(
      loadApp(fixture('no-default.ts')),
      /no-default\.ts has no default export/
    )
  })

  test('rejects a default export that is not a Kovex app', async () => {
    await assert.rejects(
      loadApp(fixture('not-kovex.ts')),
      /not a Kovex app/
    )
  })

  test('rejects and closes an app that started at import', async () => {
    await assert.rejects(
      loadApp(fixture('started.ts')),
      /started the server at import time/
    )
  })

  test('an entry without a default export gets an actionable message', async () => {
    await assert.rejects(loadApp(fixture('no-default.ts')), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.ok(error.message.includes('has no default export'), error.message)
      assert.ok(error.message.includes('export default app'), error.message)
      return true
    })
  })

  test('an import failure keeps its cause', async () => {
    await assert.rejects(loadApp(fixture('throws.ts')), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error.message, `Could not import ${fixture('throws.ts')}`)
      assert.ok(error.cause instanceof Error)
      assert.equal(error.cause.message, 'boom')
      return true
    })
  })

  test('resolves a relative entry against the working directory', async () => {
    const rel = path.relative(process.cwd(), fixture('app.ts'))
    const app = await loadApp(rel)
    assert.equal(app.started, false)
    await app.close()
  })

  test('loadApp imports a TypeScript entry without tsx', () => {
    const run = spawnSync(process.execPath, ['--import', TRACE, RUNNER, fixture('decorated-app.ts')], { encoding: 'utf8', timeout: RUNNER_TIMEOUT_MS })
    assert.equal(run.stdout, 'ROUTES 1\n', run.stderr)
    const resolved = run.stderr.split('\n').filter((line) => line.startsWith(RESOLVED_PREFIX))
    assert.deepEqual(resolved.filter((line) => line.includes(TSX_PACKAGE)), [])
  })

  test('loadApp leaves no loader behind', async () => {
    const before = await loadApp(fixture('app.ts'))
    await before.close()
    // A project file imported after loadApp returned must not carry the loader's generation query.
    const later: { url: string } = await import('./fixtures/reports-url.ts')
    assert.equal(new URL(later.url).search, '')
  })
})
