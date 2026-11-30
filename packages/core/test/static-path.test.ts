import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { isFingerprintedAsset } from '../src/plugins/static/index.ts'
import { resolveStaticPath } from '../src/plugins/static/static-path.ts'

const ROOT = path.resolve('/srv/site/public')
const REFUSED_ATTEMPTS = [
  '/../secret', '/%2e%2e/secret', '/%2E%2E%2Fsecret', '/..%5csecret', '/a/../../secret', '/%00', '/.env', '/.git/config', '/a\\b',
  '/a//b', '/a/./b', '/%2e/a', '/a/%2e%2e/b', '/%zz', '/%e0%a4%a', 'etc/passwd', '', '/a%00.txt', '/..', '/a/.hidden/b', '/C:\\Windows\\win.ini'
]

for (const attempt of REFUSED_ATTEMPTS) {
  test(`resolveStaticPath refuses ${JSON.stringify(attempt)}`, () => assert.equal(resolveStaticPath(ROOT, attempt), undefined))
}

test('resolveStaticPath keeps a plain nested path inside root', () => {
  assert.equal(resolveStaticPath(ROOT, '/assets/css/site.css'), path.join(ROOT, 'assets', 'css', 'site.css'))
})

test('resolveStaticPath decodes an escaped character once', () => {
  assert.equal(resolveStaticPath(ROOT, '/r%C3%A9sum%C3%A9.pdf'), path.join(ROOT, 'résumé.pdf'))
})

test('resolveStaticPath gives the root itself for a slash', () => {
  assert.equal(resolveStaticPath(ROOT, '/'), ROOT)
})

test('resolveStaticPath treats a doubly escaped dot as a plain name, never as a dot', () => {
  assert.equal(resolveStaticPath(ROOT, '/a%252e%252e'), path.join(ROOT, 'a%2e%2e'))
})

test('isFingerprintedAsset is true for /assets/index-B3k9xq2L.js', () => assert.equal(isFingerprintedAsset('/assets/index-B3k9xq2L.js'), true))
test('isFingerprintedAsset is true for /assets/main.3f9a1c2b.css', () => assert.equal(isFingerprintedAsset('/assets/main.3f9a1c2b.css'), true))
test('isFingerprintedAsset is true for a nested file under /assets/', () => assert.equal(isFingerprintedAsset('/assets/js/app-3f9a1c2b.js'), true))
test('isFingerprintedAsset is false for /assets/my-document.pdf', () => assert.equal(isFingerprintedAsset('/assets/my-document.pdf'), false))
test('isFingerprintedAsset is false for /main.3f9a1c2b.js outside /assets/', () => assert.equal(isFingerprintedAsset('/main.3f9a1c2b.js'), false))
test('isFingerprintedAsset is false for a hash shorter than 8', () => assert.equal(isFingerprintedAsset('/assets/app-3f9a1c.js'), false))
test('isFingerprintedAsset is false for /assets/index.html', () => assert.equal(isFingerprintedAsset('/assets/index.html'), false))
test('isFingerprintedAsset is false for a name without an extension and no hash', () => assert.equal(isFingerprintedAsset('/assets/'), false))
