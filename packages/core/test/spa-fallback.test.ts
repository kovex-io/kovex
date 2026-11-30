import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Kovex, createLogger } from '../src/index.ts'
import { inject } from '../src/testing/index.ts'
import { Static, type StaticConfig } from '../src/plugins/static/index.ts'

const HTML_ACCEPT = { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8' }
const INDEX_HTML = '<!doctype html><title>app</title>'
let base = ''
let root = ''

before(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'kovex-spa-'))
  root = path.join(base, 'public')
  await mkdir(root)
  await writeFile(path.join(root, 'index.html'), INDEX_HTML)
})

after(async () => { await rm(base, { recursive: true, force: true }) })

function appWith(config: Partial<StaticConfig> = {}): Kovex {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(Static, { root, spa: { exclude: ['/api'] }, ...config })
  app.get('/api/ping', () => ({ ok: true }))
  return app
}

test('an unknown page asked for as HTML gets index.html', async () => {
  const response = await inject(appWith(), { path: '/settings/profile', headers: HTML_ACCEPT })
  assert.equal(response.status, 200)
  assert.equal(response.text(), INDEX_HTML)
  assert.equal(response.headers['cache-control'], 'no-cache')
})

test('an unknown path with a file extension gets 404', async () => {
  const response = await inject(appWith(), { path: '/missing.js', headers: HTML_ACCEPT })
  assert.equal(response.status, 404)
})

test('a path whose escaped last segment holds a dot gets 404', async () => {
  const response = await inject(appWith(), { path: '/missing%2Ejs', headers: HTML_ACCEPT })
  assert.equal(response.status, 404)
})

test('a path under an exclude prefix keeps the kernel 404', async () => {
  const response = await inject(appWith(), { path: '/api/unknown', headers: HTML_ACCEPT })
  assert.equal(response.status, 404)
  assert.notEqual(response.text(), INDEX_HTML)
})

test('an exclude prefix with a trailing slash excludes the paths under it', async () => {
  const response = await inject(appWith({ spa: { exclude: ['/api/'] } }), { path: '/api/missing', headers: HTML_ACCEPT })
  assert.equal(response.status, 404)
})

test('an exclude prefix matches the decoded path', async () => {
  const app = appWith({ spa: { exclude: ['/api'] } })
  assert.equal((await inject(app, { path: '/%61pi/missing', headers: HTML_ACCEPT })).status, 404)
  assert.equal((await inject(app, { path: '/api/missing', headers: HTML_ACCEPT })).status, 404)
})

test('an exclude prefix does not exclude a longer sibling name', async () => {
  const response = await inject(appWith({ spa: { exclude: ['/api'] } }), { path: '/apix', headers: HTML_ACCEPT })
  assert.equal(response.text(), INDEX_HTML)
})

test('a request that accepts only JSON gets 404', async () => {
  const response = await inject(appWith(), { path: '/settings', headers: { accept: 'application/json' } })
  assert.equal(response.status, 404)
})

test('a request with no Accept header gets 404', async () => {
  const response = await inject(appWith(), { path: '/settings' })
  assert.equal(response.status, 404)
})

test('a request that refuses text/html with q=0 gets 404', async () => {
  const response = await inject(appWith(), { path: '/settings', headers: { accept: 'text/html;q=0, */*' } })
  assert.equal(response.status, 404)
})

test('a POST to an unknown page gets 404', async () => {
  const response = await inject(appWith(), { method: 'POST', path: '/settings', headers: HTML_ACCEPT })
  assert.equal(response.status, 404)
})

test('without spa an unknown page asked for as HTML gets 404', async () => {
  const response = await inject(appWith({ spa: undefined }), { path: '/settings', headers: HTML_ACCEPT })
  assert.equal(response.status, 404)
})

test('a route wins over the single-page fallback', async () => {
  const response = await inject(appWith(), { path: '/api/ping', headers: HTML_ACCEPT })
  assert.deepEqual(response.json(), { ok: true })
})

test('spa: true uses index.html and no exclusions', async () => {
  const response = await inject(appWith({ spa: true }), { path: '/api/unknown', headers: HTML_ACCEPT })
  assert.equal(response.text(), INDEX_HTML)
})

test('a refused path never falls back to index.html', async () => {
  const response = await inject(appWith(), { path: '/..%2Fsecret', headers: HTML_ACCEPT })
  assert.equal(response.status, 404)
})
