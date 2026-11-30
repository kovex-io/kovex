import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { isIgnoredPath } from '../src/dev/ignored-path.ts'

const ROOT_UNDER_DIST = '/home/me/dist/app'

describe('isIgnoredPath', () => {
  test('a project stored under a directory named like an ignored one is not ignored', () => {
    assert.equal(isIgnoredPath(`${ROOT_UNDER_DIST}/src/routes.ts`, ROOT_UNDER_DIST), false)
  })

  test('an ignored directory inside the project is ignored at any depth', () => {
    assert.equal(isIgnoredPath(`${ROOT_UNDER_DIST}/dist/server.mjs`, ROOT_UNDER_DIST), true)
    assert.equal(isIgnoredPath(`${ROOT_UNDER_DIST}/packages/a/node_modules/x/index.js`, ROOT_UNDER_DIST), true)
  })

  test('a file outside the root is judged by the segments that lead to it', () => {
    assert.equal(isIgnoredPath('/home/me/dist/shared/src/x.ts', ROOT_UNDER_DIST), false)
    assert.equal(isIgnoredPath('/home/me/dist/node_modules/pkg/x.js', ROOT_UNDER_DIST), true)
  })

  test('a file whose name only starts like an ignored directory is not ignored', () => {
    assert.equal(isIgnoredPath(`${ROOT_UNDER_DIST}/src/dist-helpers.ts`, ROOT_UNDER_DIST), false)
  })
})
