import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canonicalPath, hasWildcard, targetPath } from '../src/routing/path.ts'

test('strips exactly one trailing slash, never from the root', () => {
  const cases: [string, string][] = [['/a/', '/a'], ['/a', '/a'], ['/', '/'], ['//', '/'], ['/a//', '/a/'], ['/a/b/', '/a/b'], ['', '']]
  for (const [input, expected] of cases) assert.equal(canonicalPath(input), expected, JSON.stringify(input))
})

test('targetPath splits the request target at the first question mark', () => {
  assert.deepEqual(targetPath('/a/b'), { path: '/a/b', query: '' })
  assert.deepEqual(targetPath('/a?x=1&y=2'), { path: '/a', query: 'x=1&y=2' })
  assert.deepEqual(targetPath('/a?b?c'), { path: '/a', query: 'b?c' })
  assert.deepEqual(targetPath('/?'), { path: '/', query: '' })
})

test('an absolute-form target is reduced to its path and keeps its query', () => {
  assert.deepEqual(targetPath('http://example.test/thing'), { path: '/thing', query: '' })
  assert.deepEqual(targetPath('https://example.test:8080/a/b?x=1'), { path: '/a/b', query: 'x=1' })
  assert.deepEqual(targetPath('HTTP://example.test/thing'), { path: '/thing', query: '' })
  assert.deepEqual(targetPath('http://example.test?x=1'), { path: '/', query: 'x=1' })
  assert.deepEqual(targetPath('http://example.test'), { path: '/', query: '' })
})

test('targets that are not absolute-form http or https stay as they are', () => {
  for (const target of ['*', 'thing', 'ftp://example.test/thing', 'httpx://example.test/thing', '//example.test/thing'])
    assert.equal(targetPath(target).path, target, target)
})

test('hasWildcard is true only when a whole segment is the wildcard', () => {
  assert.equal(hasWildcard('/files/*'), true)
  assert.equal(hasWildcard('/files/:name'), false)
  assert.equal(hasWildcard('/files/a*'), false)
})
