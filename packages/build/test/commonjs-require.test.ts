import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '../src/build.ts'
import { runServer } from './helpers/run-server.ts'

const here = dirname(fileURLToPath(import.meta.url))
const coreEntry = join(here, '..', '..', 'core', 'src', 'index.ts')
const SCRATCH_PREFIX = 'commonjs-require-'
const PACKAGE_NAME = 'cjs-buffer-user'
const GREETING = 'from commonjs'
const ROUTE = '/greeting'

const packageSource = `const { Buffer } = require('buffer')
module.exports = { greeting: Buffer.from('${GREETING}').toString() }
`

const appSource = `import { Kovex } from '${coreEntry}'

const app = new Kovex({ handleSignals: false })
app.get('${ROUTE}', async () => (await import('${PACKAGE_NAME}')).default)

export default app
`

describe('a bundle containing CommonJS code', () => {
  let scratch: string
  let outDir: string

  before(() => {
    scratch = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX))
    outDir = mkdtempSync(join(tmpdir(), SCRATCH_PREFIX))
    const packageDir = join(scratch, 'node_modules', PACKAGE_NAME)
    mkdirSync(packageDir, { recursive: true })
    writeFileSync(join(packageDir, 'package.json'), JSON.stringify({ name: PACKAGE_NAME, main: 'index.js' }))
    writeFileSync(join(packageDir, 'index.js'), packageSource)
    writeFileSync(join(scratch, 'app.ts'), appSource)
  })

  after(() => {
    rmSync(scratch, { recursive: true, force: true })
    rmSync(outDir, { recursive: true, force: true })
  })

  test('requires a Node built-in when the route runs', async () => {
    const { outfile } = await build({ entry: join(scratch, 'app.ts'), outDir })
    const { url, stop } = await runServer(outfile)
    try {
      const response = await fetch(`${url}${ROUTE}`)
      assert.deepEqual(await response.json(), { greeting: GREETING })
    } finally {
      await stop()
    }
  })
})
