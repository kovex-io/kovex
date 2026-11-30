import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { findProjectRoot, ProjectRootNotFound } from '../src/dev/project-root.ts'

const ENTRY = '/work/app/src/server/app.ts'

function manifestsAt(...directories: string[]): (path: string) => boolean {
  const known = new Set(directories.map((dir) => `${dir}/package.json`))
  return (path) => known.has(path)
}

describe('findProjectRoot', () => {
  test('returns the nearest ancestor of the entry that holds package.json', () => {
    assert.equal(findProjectRoot(ENTRY, manifestsAt('/work/app')), '/work/app')
  })

  test('prefers a closer package.json over one further up', () => {
    assert.equal(findProjectRoot(ENTRY, manifestsAt('/work/app', '/work/app/src/server')), '/work/app/src/server')
  })

  test('names the entry when no ancestor holds package.json', () => {
    assert.throws(() => findProjectRoot(ENTRY, manifestsAt()), (error: unknown) => {
      return error instanceof ProjectRootNotFound && error.message.includes(ENTRY)
    })
  })
})
