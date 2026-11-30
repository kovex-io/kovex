import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sourceFiles } from '../../../../test-support/guards/files.ts'

let root = ''

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'kovex-guard-files-'))
  await mkdir(join(root, 'nested'))
  await writeFile(join(root, 'b.ts'), '')
  await writeFile(join(root, 'a.ts'), '')
  await writeFile(join(root, 'nested', 'c.ts'), '')
  await writeFile(join(root, 'nested', 'skip.generated.ts'), '')
  await writeFile(join(root, 'readme.md'), '')
  await writeFile(join(root, 'script.mjs'), '')
})

after(async () => {
  await rm(root, { recursive: true, force: true })
})

describe('sourceFiles', () => {
  test('returns sorted, forward-slash paths of the asked extensions only', async () => {
    const files = sourceFiles(root, { extensions: ['.ts'] })
    assert.deepEqual(files, [...files].sort())
    assert.ok(files.every((file) => file.endsWith('.ts') && !file.includes('\\')))
    assert.ok(!files.some((file) => file.endsWith('readme.md')))
  })

  test('.mjs files are scanned', () => {
    assert.ok(sourceFiles(root).some((file) => file.endsWith('/script.mjs')))
  })

  test('a file that is not source is never scanned', () => {
    assert.ok(!sourceFiles(root).some((file) => file.endsWith('readme.md')))
  })

  test('honours the exclude patterns', () => {
    const files = sourceFiles(root, { exclude: [/\.generated\.ts$/] })
    assert.ok(!files.some((file) => file.includes('generated')))
    assert.ok(files.some((file) => file.endsWith('nested/c.ts')))
  })
})
