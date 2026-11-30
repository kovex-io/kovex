import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importKovexApp, InvalidEntryError } from '../src/dev/host.ts'

const MISSING_ENTRY = '/nope/app.ts'
const MISSING_IMPORT = './missing.ts'
const MODULE_NOT_FOUND = 'ERR_MODULE_NOT_FOUND'

async function withEntry(source: string, run: (entry: string) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'kovex-import-app-'))
  const entry = join(directory, 'app.ts')
  await writeFile(entry, source)
  try {
    await run(entry)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

describe('importKovexApp', () => {
  test('an entry that cannot be found is an invalid entry', async () => {
    await assert.rejects(importKovexApp(MISSING_ENTRY), (error: unknown) => {
      assert.ok(error instanceof InvalidEntryError)
      assert.ok(error.message.includes(MISSING_ENTRY), error.message)
      assert.ok(error.cause instanceof Error && 'code' in error.cause && error.cause.code === MODULE_NOT_FOUND, 'the cause is kept')
      return true
    })
  })

  test('a missing import inside the entry is not an invalid entry', async () => {
    await withEntry(`import '${MISSING_IMPORT}'\nexport default {}\n`, async (entry) => {
      await assert.rejects(importKovexApp(entry), (error: unknown) => {
        assert.ok(error instanceof Error && !(error instanceof InvalidEntryError))
        assert.ok(error.message.includes(MISSING_IMPORT), error.message)
        return true
      })
    })
  })

  test('an entry whose default export is not an app is an invalid entry', async () => {
    await withEntry('export default {}\n', async (entry) => {
      await assert.rejects(importKovexApp(entry), InvalidEntryError)
    })
  })
})
