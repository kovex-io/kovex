import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '../src/build.ts'
import { runServer } from './helpers/run-server.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const conditionalPath = join(__dirname, 'fixtures', 'conditional-app.ts')
const conditionalServePath = join(__dirname, 'fixtures', 'conditional-serve.ts')

describe('end-to-end parity', () => {
  let devServer: { url: string; stop: () => Promise<void> }
  let builtOutDir: string
  let builtServer: { url: string; stop: () => Promise<void> }

  before(async () => {
    // Start the dev server (generic path) using the conditional app
    devServer = await runServer(conditionalServePath, ['--import', 'tsx'])

    builtOutDir = mkdtempSync(join(tmpdir(), 'kovex-parity-'))
    await build({ entry: conditionalPath, outDir: builtOutDir })

    // Start the built server (artifacts path)
    builtServer = await runServer(join(builtOutDir, 'server.mjs'))
  })

  after(async () => {
    await devServer.stop()
    await builtServer.stop()
    try {
      rmSync(builtOutDir, { recursive: true, force: true })
    } catch {
      // ignore
    }
  })

  async function assertParity(devUrl: string, builtUrl: string, path: string, init?: RequestInit) {
    const [devRes, builtRes] = await Promise.all([
      fetch(`${devUrl}${path}`, init),
      fetch(`${builtUrl}${path}`, init)
    ])

    assert.equal(builtRes.status, devRes.status, `status mismatch for ${path}`)
    assert.equal(builtRes.headers.get('content-type'), devRes.headers.get('content-type'), `content-type mismatch for ${path}`)

    const devBody = await devRes.text()
    const builtBody = await builtRes.text()

    if (devBody && builtBody) {
      const devJson = JSON.parse(devBody)
      const builtJson = JSON.parse(builtBody)
      // Ignore x-request-id which may differ
      delete devJson['x-request-id']
      delete builtJson['x-request-id']
      assert.deepEqual(builtJson, devJson, `body mismatch for ${path}`)
    } else {
      assert.equal(builtBody, devBody, `empty body mismatch for ${path}`)
    }
  }

  test('valid params /users/1', async () => {
    await assertParity(devServer.url, builtServer.url, '/users/1')
  })

  test('invalid params /users/abc', async () => {
    await assertParity(devServer.url, builtServer.url, '/users/abc')
  })

  test('invalid params /users/0', async () => {
    await assertParity(devServer.url, builtServer.url, '/users/0')
  })

  test('invalid params /users/007', async () => {
    await assertParity(devServer.url, builtServer.url, '/users/007')
  })

  test('invalid params /users/1e3', async () => {
    await assertParity(devServer.url, builtServer.url, '/users/1e3')
  })

  test('valid query /users/1?limit=10&flag=true', async () => {
    await assertParity(devServer.url, builtServer.url, '/users/1?limit=10&flag=true')
  })

  test('query with unknown key', async () => {
    await assertParity(devServer.url, builtServer.url, '/users/1?unknown=1')
  })

  test('valid body POST /users', async () => {
    await assertParity(devServer.url, builtServer.url, '/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Bob' })
    })
  })

  test('invalid body POST /users (wrong type)', async () => {
    await assertParity(devServer.url, builtServer.url, '/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 123 })
    })
  })

  test('body with unknown key', async () => {
    await assertParity(devServer.url, builtServer.url, '/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Bob', extra: 1 })
    })
  })

  test('body with __proto__', async () => {
    await assertParity(devServer.url, builtServer.url, '/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"__proto__":{"x":1},"name":"Bob"}'
    })
  })

  test('malformed JSON body', async () => {
    await assertParity(devServer.url, builtServer.url, '/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{not valid json'
    })
  })

  test('wrong content-type', async () => {
    await assertParity(devServer.url, builtServer.url, '/users', {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: 'name=Bob'
    })
  })

  test('HEAD /users/1 uses generic path', async () => {
    const [devRes, builtRes] = await Promise.all([
      fetch(`${devServer.url}/users/1`, { method: 'HEAD' }),
      fetch(`${builtServer.url}/users/1`, { method: 'HEAD' })
    ])
    assert.equal(builtRes.status, devRes.status)
    assert.equal(builtRes.headers.get('content-type'), devRes.headers.get('content-type'))
  })

  test('bundle report shows fast path for params of GET /users/:id', async () => {
    const result = await build({ entry: conditionalPath, outDir: mkdtempSync(join(tmpdir(), 'kovex-report-')) })
    const paramsEntry = result.report.find(r => r.key === 'GET /users/:id#params')
    assert.ok(paramsEntry, 'params entry should exist in report')
    assert.equal(paramsEntry.status, 'fast', 'params of GET /users/:id should use fast path')
  })
})