import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildKovexApp, launchesFor, MEMORY_SERVERS } from '../../../scripts/lib/cost-run.ts'
import { runServer } from './helpers/run-server.ts'

const OK = 200
const CREATED = 201
const BODY = { name: 'Bo', email: 'bo@example.com' }

let directory = ''
let builtFile = ''

before(() => {
  directory = mkdtempSync(join(tmpdir(), 'kovex-cost-run-'))
  builtFile = buildKovexApp(directory)
})

after(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe('benchmark servers', () => {
  test('the memory benchmark measures the built app first, then the unbundled app and raw node:http', () => {
    assert.deepEqual(MEMORY_SERVERS, ['kovex-built', 'kovex', 'raw'])
  })

  test('the built app is launched from the kovex build output', () => {
    assert.equal(launchesFor(builtFile)['kovex-built'], builtFile)
  })

  test('the built app answers both benchmark routes', async () => {
    const server = await runServer(builtFile)
    try {
      const got = await fetch(`${server.url}/users/1`)
      assert.equal(got.status, OK)
      assert.deepEqual(await got.json(), { id: '1' })
      const posted = await fetch(`${server.url}/users`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(BODY) })
      assert.equal(posted.status, CREATED)
      assert.deepEqual(await posted.json(), { id: '1', ...BODY })
    } finally {
      await server.stop()
    }
  })
})
