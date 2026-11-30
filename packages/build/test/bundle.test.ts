import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { generateEntry, bundleEntry } from '../src/index.ts'
import { runServer } from './helpers/run-server.ts'
import { jsonOf } from '../../../test-support/values.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const examplePath = join(__dirname, '..', '..', '..', 'examples', 'aot', 'app.ts')

describe('bundleEntry', () => {
  let outDir: string

  before(async () => {
    outDir = await new Promise<string>((resolve, reject) => {
      mkdtemp(join(tmpdir(), 'kovex-build-'), (err, dir) => err ? reject(err) : resolve(dir))
    })
  })

  after(() => {
    try {
      rmSync(outDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  test('bundles the example app into one runnable file', async () => {
    const entrySource = generateEntry({ appModule: examplePath })
    const outfile = join(outDir, 'server.mjs')

    const result = await bundleEntry({
      entrySource,
      resolveDir: dirname(examplePath),
      outfile
    })

    assert.equal(result.outfile, outfile)
    assert.ok(result.bytes > 0)
    assert.ok(result.gzipBytes > 0 && result.gzipBytes < result.bytes)

    const { url, stop } = await runServer(outfile)

    try {
      const getRes = await fetch(`${url}/users/1`)
      assert.equal(getRes.status, 200)
      const getBody = await getRes.json()
      assert.deepEqual(getBody, { id: 1, name: 'Bob' })

      const postBad = await fetch(`${url}/users`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: '', email: 'x' })
      })
      assert.equal(postBad.status, 422)

      const postGood = await fetch(`${url}/users`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Bo', email: 'bo@example.com' })
      })
      assert.equal(postGood.status, 201)
    } finally {
      await stop()
    }
  })

  test('keeps class names so operationId survives minification', async () => {
    const entrySource = generateEntry({ appModule: examplePath })
    const outfile = join(outDir, 'server.mjs')

    await bundleEntry({
      entrySource,
      resolveDir: dirname(examplePath),
      outfile
    })

    const { url, stop } = await runServer(outfile)

    try {
      const res = await fetch(`${url}/users/1/operation`)
      assert.equal(res.status, 200)
      const body = await jsonOf(res)
      assert.equal(body.operationId, 'UserController.operation')
    } finally {
      await stop()
    }
  })

  test('reports sizes', async () => {
    const entrySource = generateEntry({ appModule: examplePath })
    const outfile = join(outDir, 'server.mjs')

    const result = await bundleEntry({
      entrySource,
      resolveDir: dirname(examplePath),
      outfile
    })

    assert.ok(result.bytes > 0)
    assert.ok(result.gzipBytes > 0 && result.gzipBytes < result.bytes)
  })

  test('produces a single file', async () => {
    const entrySource = generateEntry({ appModule: examplePath })
    const outfile = join(outDir, 'server.mjs')

    await bundleEntry({
      entrySource,
      resolveDir: dirname(examplePath),
      outfile
    })

    const files = readdirSync(outDir).sort()
    assert.deepEqual(files, ['server.mjs', 'server.mjs.map'])
  })

  test('a syntax error names the file and line and keeps the cause', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-bundle-broken-'))
    const broken = join(dir, 'broken.ts')
    writeFileSync(broken, 'export default {\n  oops: ,\n}\n')
    try {
      await assert.rejects(
        bundleEntry({ entrySource: generateEntry({ appModule: broken }), resolveDir: dir, outfile: join(dir, 'out', 'server.mjs') }),
        (error: unknown) => {
          assert.ok(error instanceof Error)
          assert.match(error.message, /^Bundling failed:\n/)
          assert.match(error.message, /broken\.ts:2:\d+: /)
          assert.ok(error.cause instanceof Error, 'the esbuild failure is kept as the cause')
          return true
        }
      )
      assert.deepEqual(readdirSync(dir).sort(), ['broken.ts'], 'a failed bundle writes nothing')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a module given from memory is bundled as if it were at its path, and the files go to writeDir', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kovex-bundle-memory-'))
    const writeDir = join(dir, 'staging')
    const modulePath = join(dir, 'out', 'given.mjs')
    try {
      const result = await bundleEntry({
        entrySource: `import value from ${JSON.stringify(modulePath)}\nconsole.log(value)\n`,
        resolveDir: dir,
        outfile: join(dir, 'out', 'server.mjs'),
        minify: false,
        inMemoryModule: { path: modulePath, contents: 'export default "from memory"\n' },
        writeDir
      })
      assert.equal(result.outfile, join(dir, 'out', 'server.mjs'))
      assert.deepEqual(readdirSync(dir).sort(), ['staging'], 'nothing is written beside the outfile')
      assert.deepEqual(readdirSync(writeDir).sort(), ['server.mjs', 'server.mjs.map'])
      const written = readFileSync(join(writeDir, 'server.mjs'), 'utf8')
      assert.match(written, /from memory/)
      assert.equal(result.bytes, Buffer.byteLength(written))
      const map: { sources: string[] } = JSON.parse(readFileSync(join(writeDir, 'server.mjs.map'), 'utf8'))
      assert.ok(map.sources.includes('given.mjs'), `sources describe the outfile's directory: ${map.sources.join(', ')}`)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
