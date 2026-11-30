import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Kovex, createLogger } from '../src/index.ts'
import { inject, type InjectRequest, type InjectResponse } from '../src/testing/index.ts'
import { SecurityHeaders } from '../src/plugins/security-headers/index.ts'
import { Static, StaticConfigError, type StaticConfig } from '../src/plugins/static/index.ts'

const INDEX_HTML = '<!doctype html><title>home</title>'
const APP_JS = 'console.log("app")'
const SECRET = 'top secret outside the root'
const ENV_TEXT = 'API_KEY=hunter2'
const BIG_BYTES = 200_000
const FILE_TIME = new Date('2026-01-02T03:04:05.000Z')
const HOUR_MS = 3_600_000
const YEAR_CACHE = 'public, max-age=31536000, immutable'
const REVALIDATE = 'no-cache'
let base = ''
let root = ''
let bigContent = Buffer.alloc(0)

const sha256 = (data: Buffer): string => createHash('sha256').update(data).digest('hex')

before(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'kovex-static-'))
  root = path.join(base, 'public')
  bigContent = Buffer.from(Array.from({ length: BIG_BYTES }, (_, i) => (i * 31) % 251))
  await mkdir(path.join(root, 'assets'), { recursive: true })
  await mkdir(path.join(root, 'docs'))
  await mkdir(path.join(root, 'empty'))
  await mkdir(path.join(root, '.git'))
  await writeFile(path.join(root, 'index.html'), INDEX_HTML)
  await writeFile(path.join(root, 'docs', 'index.html'), '<p>docs</p>')
  await writeFile(path.join(root, 'assets', 'app-3f9a1c2b.js'), APP_JS)
  await writeFile(path.join(root, 'assets', 'my-document.txt'), 'plain')
  await writeFile(path.join(root, 'hello.txt'), 'hello')
  await writeFile(path.join(root, 'shadowed.txt'), 'from the file')
  await writeFile(path.join(root, 'big.bin'), bigContent)
  await writeFile(path.join(root, '.env'), ENV_TEXT)
  await writeFile(path.join(root, '.git', 'config'), 'git')
  await writeFile(path.join(base, 'secret.txt'), SECRET)
  await symlink(path.join(base, 'secret.txt'), path.join(root, 'leak.txt'))
  await symlink(path.join(base, '..'), path.join(root, 'up'))
  await symlink(path.join(root, '.env'), path.join(root, 'env-alias.txt'))
  await symlink(path.join(root, 'hello.txt'), path.join(root, 'hello-alias.txt'))
  await symlink(base, path.join(root, 'outside-dir'))
  await utimes(path.join(root, 'hello.txt'), FILE_TIME, FILE_TIME)
})

after(async () => { await rm(base, { recursive: true, force: true }) })

function appWith(config: Partial<StaticConfig> = {}): Kovex {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(SecurityHeaders)
  app.install(Static, { root, ...config })
  app.get('/shadowed.txt', () => 'from the route')
  return app
}

const get = (request: Partial<InjectRequest> & Pick<InjectRequest, 'path'>, config?: Partial<StaticConfig>): Promise<InjectResponse> =>
  inject(appWith(config), request)

test('a file under root is sent with its content type and ETag', async () => {
  const response = await get({ path: '/assets/my-document.txt' })
  assert.equal(response.status, 200)
  assert.equal(response.text(), 'plain')
  assert.equal(response.headers['content-type'], 'text/plain; charset=utf-8')
  assert.match(String(response.headers['etag']), /^W\/"[0-9a-f]+-[0-9a-f]+"$/)
  assert.ok(response.headers['last-modified'])
})

test('a JavaScript file is sent as text/javascript', async () => {
  const response = await get({ path: '/assets/app-3f9a1c2b.js' })
  assert.equal(response.headers['content-type'], 'text/javascript; charset=utf-8')
})

test('a file with an unknown extension is sent as application/octet-stream', async () => {
  const response = await get({ path: '/big.bin' })
  assert.equal(response.headers['content-type'], 'application/octet-stream')
})

test('a query string does not stop an asset from being served', async () => {
  const response = await get({ path: '/assets/app-3f9a1c2b.js?v=2' })
  assert.equal(response.status, 200)
  assert.equal(response.text(), APP_JS)
  assert.equal(response.headers['cache-control'], YEAR_CACHE)
})

test('a matching If-None-Match gets 304 with no body', async () => {
  const app = appWith()
  const first = await inject(app, { path: '/hello.txt' })
  const etag = String(first.headers['etag'])
  const second = await inject(app, { path: '/hello-alias.txt', headers: { 'if-none-match': `"other", ${etag}` } })
  assert.equal(second.status, 304)
  assert.equal(second.body.length, 0)
  assert.equal(second.headers['etag'], etag)
})

test('a non-matching If-None-Match gets the file', async () => {
  const response = await get({ path: '/hello-alias.txt', headers: { 'if-none-match': '"nope"' } })
  assert.equal(response.status, 200)
})

test('If-Modified-Since at the file time gets 304', async () => {
  const response = await get({ path: '/hello-alias.txt', headers: { 'if-modified-since': FILE_TIME.toUTCString() } })
  assert.equal(response.status, 304)
})

test('If-Modified-Since after the file time gets 304', async () => {
  const response = await get({ path: '/hello-alias.txt', headers: { 'if-modified-since': new Date(FILE_TIME.getTime() + HOUR_MS).toUTCString() } })
  assert.equal(response.status, 304)
})

test('If-Modified-Since before the file time gets the file', async () => {
  const response = await get({ path: '/hello-alias.txt', headers: { 'if-modified-since': new Date(FILE_TIME.getTime() - HOUR_MS).toUTCString() } })
  assert.equal(response.status, 200)
})

test('a malformed If-Modified-Since is ignored', async () => {
  const response = await get({ path: '/hello-alias.txt', headers: { 'if-modified-since': 'yesterday-ish' } })
  assert.equal(response.status, 200)
})

test('If-None-Match wins over If-Modified-Since', async () => {
  const response = await get({ path: '/hello-alias.txt', headers: { 'if-none-match': '"nope"', 'if-modified-since': FILE_TIME.toUTCString() } })
  assert.equal(response.status, 200)
})

test('a fingerprinted asset is cached for a year', async () => {
  const response = await get({ path: '/assets/app-3f9a1c2b.js' })
  assert.equal(response.headers['cache-control'], YEAR_CACHE)
})

test('index.html is always rechecked', async () => {
  const response = await get({ path: '/index.html' })
  assert.equal(response.headers['cache-control'], REVALIDATE)
})

test('an asset under /assets/ without a hash is rechecked', async () => {
  const response = await get({ path: '/assets/my-document.txt' })
  assert.equal(response.headers['cache-control'], REVALIDATE)
})

test('a 304 carries the cache policy of the file', async () => {
  const app = appWith()
  const etag = String((await inject(app, { path: '/assets/app-3f9a1c2b.js' })).headers['etag'])
  const response = await inject(app, { path: '/assets/app-3f9a1c2b.js', headers: { 'if-none-match': etag } })
  assert.equal(response.status, 304)
  assert.equal(response.headers['cache-control'], YEAR_CACHE)
})

test('the immutable rule can be replaced', async () => {
  const response = await get({ path: '/hello.txt' }, { immutable: (urlPath) => urlPath === '/hello.txt' })
  assert.equal(response.headers['cache-control'], YEAR_CACHE)
})

test('a symlink pointing outside root is not followed', { skip: process.platform === 'win32' }, async () => {
  const response = await get({ path: '/leak.txt' })
  assert.equal(response.status, 404)
  assert.ok(!response.text().includes(SECRET))
})

test('a symlinked directory pointing outside root is not followed', { skip: process.platform === 'win32' }, async () => {
  for (const target of ['/outside-dir/secret.txt', '/up/secret.txt']) assert.equal((await get({ path: target })).status, 404, target)
})

test('a visible symlink to a hidden file inside root is not served', { skip: process.platform === 'win32' }, async () => {
  const response = await get({ path: '/env-alias.txt' })
  assert.equal(response.status, 404)
  assert.ok(!response.text().includes(ENV_TEXT))
})

test('a symlink that stays inside root is served', { skip: process.platform === 'win32' }, async () => {
  const response = await get({ path: '/hello-alias.txt' })
  assert.equal(response.text(), 'hello')
})

test('hidden files and folders are never served', async () => {
  for (const target of ['/.env', '/.git/config', '/.git', '/%2eenv', '/.env?x=1']) assert.equal((await get({ path: target })).status, 404, target)
})

test('traversal attempts get the kernel 404 and nothing is read outside root', async () => {
  const attempts = ['/../secret.txt', '/%2e%2e/secret.txt', '/%2E%2E%2Fsecret.txt', '/..%5csecret.txt', '/a/../../secret.txt', '/%00', '//secret.txt', '/./hello.txt', '/docs/../hello.txt', '/%2fetc%2fpasswd', '/hello.txt%00.png', `/${path.join(base, 'secret.txt')}`, '/..\\secret.txt', '/%5c..%5csecret.txt']
  for (const target of attempts) {
    const response = await get({ path: target })
    assert.equal(response.status, 404, target)
    assert.ok(!response.text().includes(SECRET), target)
  }
})

test('traversal over a real socket never reaches a file outside root', async () => {
  const app = appWith()
  const { port } = await app.listen(0)
  try {
    for (const target of ['/../secret.txt', '/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/../../secret.txt', '/%2e%2e%5csecret.txt']) {
      const raw = await rawRequest(port, `GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
      assert.ok(!raw.includes(SECRET), target)
      assert.match(raw, /^HTTP\/1\.1 (404|400) /, target)
    }
  } finally {
    await app.close()
  }
})

function rawRequest(port: number, text: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    const socket = connect(port, '127.0.0.1', () => socket.write(text))
    socket.on('data', (chunk: Buffer) => chunks.push(chunk))
    socket.on('error', reject)
    socket.on('close', () => resolve(Buffer.concat(chunks).toString('latin1')))
  })
}

test('a request for a directory with no index is a 404, not a listing', async () => {
  for (const target of ['/empty', '/empty/', '/assets']) assert.equal((await get({ path: target })).status, 404, target)
})

test('a route wins over a file at the same path', async () => {
  const response = await get({ path: '/shadowed.txt' })
  assert.equal(response.text(), 'from the route')
})

test('a POST to a file path is not served', async () => {
  const response = await get({ method: 'POST', path: '/assets/my-document.txt' })
  assert.equal(response.status, 404)
})

test('a DELETE to a file path is not served', async () => {
  const response = await get({ method: 'DELETE', path: '/assets/my-document.txt' })
  assert.equal(response.status, 404)
})

test('a directory request serves its index.html', async () => {
  for (const target of ['/', '/docs', '/docs/']) {
    const response = await get({ path: target })
    assert.equal(response.status, 200, target)
    assert.equal(response.headers['content-type'], 'text/html; charset=utf-8')
  }
  assert.equal((await get({ path: '/docs' })).text(), '<p>docs</p>')
})

test('HEAD gets the headers and no body', async () => {
  const response = await get({ method: 'HEAD', path: '/assets/my-document.txt' })
  assert.equal(response.status, 200)
  assert.equal(response.body.length, 0)
  assert.equal(response.headers['content-type'], 'text/plain; charset=utf-8')
  assert.ok(response.headers['etag'])
})

test('a Range header is ignored and the whole file is sent', async () => {
  const response = await get({ path: '/assets/my-document.txt', headers: { range: 'bytes=1-2' } })
  assert.equal(response.status, 200)
  assert.equal(response.text(), 'plain')
  assert.equal(response.headers['content-range'], undefined)
  assert.equal(response.headers['accept-ranges'], undefined)
})

test('a file over 64 KiB is streamed and arrives whole', async () => {
  const app = appWith()
  const { port } = await app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/big.bin`)
    assert.equal(response.status, 200)
    assert.equal(sha256(Buffer.from(await response.arrayBuffer())), sha256(bigContent))
    assert.ok(response.headers.get('etag'))
  } finally {
    await app.close()
  }
})

test('a small file is sent with its length over a socket', async () => {
  const app = appWith()
  const { port } = await app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/assets/my-document.txt`)
    assert.equal(response.headers.get('content-length'), '5')
    assert.equal(await response.text(), 'plain')
  } finally {
    await app.close()
  }
})

test('a file over 64 KiB over inject arrives whole', async () => {
  const response = await get({ path: '/big.bin' })
  assert.equal(sha256(response.body), sha256(bigContent))
})

test('a HEAD of a file over 64 KiB has no body', async () => {
  const response = await get({ method: 'HEAD', path: '/big.bin' })
  assert.equal(response.status, 200)
  assert.equal(response.body.length, 0)
})

test('SecurityHeaders are on a static reply', async () => {
  const response = await get({ path: '/hello-alias.txt' })
  assert.equal(response.headers['x-content-type-options'], 'nosniff')
})

test('a prefix serves files only under it', async () => {
  const app = appWith({ prefix: '/static' })
  assert.equal((await inject(app, { path: '/static/hello-alias.txt' })).text(), 'hello')
  assert.equal((await inject(app, { path: '/hello-alias.txt' })).status, 404)
  assert.equal((await inject(app, { path: '/staticx/hello-alias.txt' })).status, 404)
})

test('a root that does not exist is refused at install', () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  assert.throws(() => app.install(Static, { root: path.join(base, 'nope') }), StaticConfigError)
})

test('an index that names a path is refused at install', () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  assert.throws(() => app.install(Static, { root, index: '../secret.txt' }), StaticConfigError)
})

test('a prefix that does not start with a slash is refused at install', () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  assert.throws(() => app.install(Static, { root, prefix: 'static' }), StaticConfigError)
})
