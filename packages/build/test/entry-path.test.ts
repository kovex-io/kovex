import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { resolveEntry } from '../src/commands/entry-path.ts'

const always = (): boolean => true
const never = (): boolean => false

describe('resolveEntry', () => {
  test('a relative entry is resolved against cwd', () => {
    assert.equal(resolveEntry('app.ts', { cwd: '/p', exists: always }), '/p/app.ts')
  })

  test('an absolute entry is kept', () => {
    assert.equal(resolveEntry('/other/app.ts', { cwd: '/p', exists: always }), '/other/app.ts')
  })

  test('a missing entry is a usage error naming the absolute path', () => {
    assert.throws(() => resolveEntry('typo.ts', { cwd: '/p', exists: never }), { name: 'UsageError', message: 'Entry not found: /p/typo.ts' })
  })

  test('a path with a space is resolved unchanged', () => {
    assert.equal(resolveEntry('src/app.ts', { cwd: '/my project', exists: always }), '/my project/src/app.ts')
  })

  test('existence is checked on the absolute path', () => {
    const asked: string[] = []
    resolveEntry('app.ts', { cwd: '/p', exists: (path) => { asked.push(path); return true } })
    assert.deepEqual(asked, ['/p/app.ts'])
  })
})
