import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findProcessExits } from '../../../../test-support/guards/process-exit.ts'
import { processExitHits } from '../../../../test-support/guards/run.ts'
import { parseSource } from '../../../../test-support/guards/parse.ts'

const hits = (text: string) => findProcessExits(parseSource('sample.ts', text)).map((hit) => hit.line)

describe('process exit scanner', () => {
  test('process.exit(1) is found', () => {
    assert.deepEqual(hits('process.exit(1)'), [1])
  })

  test('assigning process.exitCode is found', () => {
    assert.deepEqual(hits('process.exitCode = 2'), [1])
  })

  test('an exit through an injected port is not found', () => {
    assert.deepEqual(hits('class Shutdown { exit() { this.#process.exit(0) } }'), [])
  })

  test('a comment or a string containing process.exit is not found', () => {
    assert.deepEqual(hits('// process.exit(1)\nconst message = "process.exit(0)"'), [])
  })

  test('an exit reached through globalThis is found', () => {
    assert.deepEqual(hits('globalThis.process.exit(1)'), [1])
  })

  test('an exit reached with a string key is found', () => {
    assert.deepEqual(hits("process['exit'](1)"), [1])
  })

  test('an exit taken out of process by destructuring is found', () => {
    assert.deepEqual(hits('const { exit } = process'), [1])
  })

  test('another member taken out of process is not', () => {
    assert.deepEqual(hits('const { argv } = process'), [])
  })

  test('process.exit in a .mjs script is reported', async () => {
    const root = await mkdtemp(join(tmpdir(), 'kovex-guard-exit-'))
    try {
      await writeFile(join(root, 'script.mjs'), 'process.exit(1)\n')
      assert.deepEqual(processExitHits(root, ['.'], []).map((hit) => hit.file), ['script.mjs'])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
