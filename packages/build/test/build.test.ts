import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '../src/build.ts'
import { bundleEntry } from '../src/bundle.ts'
import { loadApp } from '../src/load-app.ts'
import { Kovex, createLogger } from '@kovex/core'
import { runServer } from './helpers/run-server.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const examplePath = join(__dirname, '..', '..', '..', 'examples', 'aot', 'app.ts')
const throwsPath = join(__dirname, 'fixtures', 'throws.ts')
const otherAppPath = join(__dirname, 'fixtures', 'app.ts')
const STAGING_PREFIX = '.kovex-build-'
const CLOSE_FAILED = 'close failed on purpose'

function snapshot(dir: string): Map<string, string> {
  return new Map(readdirSync(dir).sort().map((name) => [name, readFileSync(join(dir, name), 'base64')]))
}

// Bundles for real, so every file a build writes exists, and fails afterwards.
const failingBundle: typeof bundleEntry = async (options) => {
  await bundleEntry(options)
  throw new Error('bundle failed on purpose')
}

describe('build', () => {
  let outDir: string

  before(() => {
    outDir = mkdtempSync(join(tmpdir(), 'kovex-build-'))
  })

  after(() => {
    try {
      rmSync(outDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  test('writes server.mjs and manifest.json for the example app', async () => {
    const result = await build({ entry: examplePath, outDir })

    assert.ok(result.outfile.endsWith('server.mjs'))
    assert.ok(result.manifestFile.endsWith('manifest.json'))
    assert.equal(result.manifest.version, 1)

    const manifest = result.manifest
    const getUserRoute = manifest.routes.find(r => r.method === 'GET' && r.pattern === '/users/:id')
    assert.ok(getUserRoute, 'GET /users/:id route should exist')
    assert.ok(getUserRoute.schemas.some(s => s.part === 'params'), 'should have params schema')

    const postUserRoute = manifest.routes.find(r => r.method === 'POST' && r.pattern === '/users')
    assert.ok(postUserRoute, 'POST /users route should exist')
    assert.ok(postUserRoute.schemas.some(s => s.part === 'body'), 'should have body schema')

    const { url, stop } = await runServer(result.outfile)

    try {
      const res = await fetch(`${url}/users/1`)
      assert.equal(res.status, 200)
      const body = await res.json()
      assert.deepEqual(body, { id: 1, name: 'Bob' })
    } finally {
      await stop()
    }
  })

  test('a second build into the same directory succeeds', async () => {
    await build({ entry: examplePath, outDir })
    const result = await build({ entry: examplePath, outDir })
    assert.ok(result.outfile)
    assert.ok(result.manifestFile)
  })

  test('does not create outDir when the entry fails to import', async () => {
    const failDir = join(tmpdir(), 'kovex-build-fail-' + Date.now())

    await assert.rejects(
      build({ entry: throwsPath, outDir: failDir }),
      /throws\.ts/
    )

    assert.equal(existsSync(failDir), false)
  })

  test('artifacts.mjs is written next to server.mjs; report is returned', async () => {
    const result = await build({ entry: examplePath, outDir: mkdtempSync(join(tmpdir(), 'kovex-build-artifacts-')) })

    assert.ok(result.artifactsFile.endsWith('artifacts.mjs'))
    assert.ok(existsSync(result.artifactsFile), 'artifacts.mjs should exist')

    const report = result.report
    assert.ok(Array.isArray(report))
    assert.ok(report.length > 0, 'report should have entries')

    for (const entry of report) {
      assert.ok(entry.key)
      assert.ok(entry.part)
      assert.ok(['fast', 'generic'].includes(entry.status))
      if (entry.status === 'generic') {
        assert.ok(entry.reason)
      }
    }
  })

  test('a failed bundle leaves the previous output byte-for-byte unchanged', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-build-staged-'))
    try {
      await build({ entry: examplePath, outDir: dir })
      const before = snapshot(dir)
      assert.deepEqual([...before.keys()], ['artifacts.mjs', 'manifest.json', 'server.mjs', 'server.mjs.map'])

      await assert.rejects(build({ entry: otherAppPath, outDir: dir }, { loadApp, bundle: failingBundle }), /bundle failed on purpose/)

      assert.deepEqual(snapshot(dir), before)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a successful build leaves no staging directory', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-build-staged-'))
    try {
      await build({ entry: examplePath, outDir: dir })
      assert.deepEqual(readdirSync(dir).filter((name) => name.startsWith(STAGING_PREFIX)), [])
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the output does not depend on the staging directory: two builds are byte-for-byte the same', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-build-staged-'))
    try {
      await build({ entry: examplePath, outDir: dir, minify: false })
      const first = snapshot(dir)
      await build({ entry: examplePath, outDir: dir, minify: false })
      assert.deepEqual(snapshot(dir), first)
      assert.doesNotMatch(readFileSync(join(dir, 'server.mjs.map'), 'utf8'), /\.kovex-build-/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('build closes the app it loaded', () => {
  const quietLogger = createLogger({ level: 'silent' })
  const failingCloseApp = (): Kovex => {
    const app = new Kovex({ banner: false, handleSignals: false, logger: quietLogger })
    app.close = async () => { throw new Error(CLOSE_FAILED) }
    return app
  }
  const closeRecordingApp = (): { app: Kovex; closed: () => boolean } => {
    let closed = false
    const app = new Kovex({ banner: false, handleSignals: false, logger: quietLogger })
    app.onShutdown(() => { closed = true })
    return { app, closed: () => closed }
  }

  test('the app is closed when the build ends', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-build-close-'))
    try {
      const { app, closed } = closeRecordingApp()
      await build({ entry: otherAppPath, outDir: dir }, { loadApp: async () => app, bundle: bundleEntry })
      assert.equal(closed(), true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('the app is closed when bundling fails', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-build-close-'))
    try {
      const { app, closed } = closeRecordingApp()
      await assert.rejects(build({ entry: otherAppPath, outDir: dir }, { loadApp: async () => app, bundle: failingBundle }), /bundle failed on purpose/)
      assert.equal(closed(), true)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a failing close does not replace the bundle error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-build-close-'))
    try {
      const app = failingCloseApp()
      await assert.rejects(build({ entry: otherAppPath, outDir: dir }, { loadApp: async () => app, bundle: failingBundle }), /bundle failed on purpose/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a failing close surfaces when the build itself succeeded', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-build-close-'))
    try {
      const app = failingCloseApp()
      await assert.rejects(build({ entry: otherAppPath, outDir: dir }, { loadApp: async () => app, bundle: bundleEntry }), /close failed on purpose/)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
