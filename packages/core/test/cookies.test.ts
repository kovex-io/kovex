import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, HttpError, HttpHeader, HttpStatus, createLogger } from '../src/index.ts'
import { inject } from '../src/testing/index.ts'
import { CookieError, CookieSigner, Cookies, cookiesOf, type CookiesConfig } from '../src/plugins/cookies/index.ts'

const SECRET = 'a'.repeat(32)
const FORGED_SECRET = 'f'.repeat(32)

function appWith(config: CookiesConfig | undefined, dev = false): Kovex {
  const app = new Kovex({ handleSignals: false, dev, logger: createLogger({ level: 'silent' }) })
  if (config === undefined) app.install(Cookies)
  else app.install(Cookies, config)
  return app
}

test('cookiesOf(ctx).get reads a request cookie', async () => {
  const app = appWith(undefined)
  app.get('/', (ctx) => cookiesOf(ctx).get('theme') ?? 'none')
  const response = await inject(app, { path: '/', headers: { cookie: 'theme=dark; other=1' } })
  assert.equal(response.text(), 'dark')
})

test('two cookies set in one handler arrive as two set-cookie values', async () => {
  const app = appWith(undefined)
  app.get('/', (ctx) => {
    cookiesOf(ctx).set('a', '1')
    cookiesOf(ctx).set('b', '2', { httpOnly: false })
    return 'ok'
  })
  const response = await inject(app, { path: '/' })
  assert.deepEqual(response.headers[HttpHeader.SetCookie], ['a=1; Path=/; HttpOnly; Secure; SameSite=Lax', 'b=2; Path=/; Secure; SameSite=Lax'])
})

test('in development a cookie is not Secure, so Safari keeps it on http://localhost', async () => {
  const app = appWith(undefined, true)
  app.get('/', (ctx) => { cookiesOf(ctx).set('sid', 'x'); return 'ok' })
  const response = await inject(app, { path: '/' })
  assert.equal(response.headers[HttpHeader.SetCookie], 'sid=x; Path=/; HttpOnly; SameSite=Lax')
})

test('configured defaults replace the built-in ones and a call overrides both', async () => {
  const app = appWith({ defaults: { path: '/app', sameSite: 'Strict' } })
  app.get('/', (ctx) => {
    cookiesOf(ctx).set('a', '1')
    cookiesOf(ctx).set('b', '2', { path: '/b', secure: undefined })
    return 'ok'
  })
  const response = await inject(app, { path: '/' })
  assert.deepEqual(response.headers[HttpHeader.SetCookie], ['a=1; Path=/app; HttpOnly; Secure; SameSite=Strict', 'b=2; Path=/b; HttpOnly; Secure; SameSite=Strict'])
})

test('delete sends the cookie empty with Max-Age=0', async () => {
  const app = appWith(undefined)
  app.get('/', (ctx) => { cookiesOf(ctx).delete('sid'); return 'ok' })
  const response = await inject(app, { path: '/' })
  assert.equal(response.headers[HttpHeader.SetCookie], 'sid=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax')
})

test('a signed cookie is read back and a forged one gives undefined', async () => {
  const app = appWith({ secrets: [SECRET] })
  app.get('/', (ctx) => cookiesOf(ctx).getSigned('sid') ?? 'none')
  const good = await inject(app, { path: '/', headers: { cookie: `sid=${encodeURIComponent(new CookieSigner([SECRET]).sign('sid', 'abc'))}` } })
  const forged = await inject(app, { path: '/', headers: { cookie: `sid=${encodeURIComponent(new CookieSigner([FORGED_SECRET]).sign('sid', 'abc'))}` } })
  const tampered = await inject(app, { path: '/', headers: { cookie: 'sid=admin.AAAA' } })
  assert.equal(good.text(), 'abc')
  assert.equal(forged.text(), 'none')
  assert.equal(tampered.text(), 'none')
})

test('a signed cookie replayed under another name gives undefined', async () => {
  const app = appWith({ secrets: [SECRET] })
  app.get('/', (ctx) => cookiesOf(ctx).getSigned('role') ?? 'none')
  const replayed = await inject(app, { path: '/', headers: { cookie: `role=${encodeURIComponent(new CookieSigner([SECRET]).sign('theme', 'admin'))}` } })
  assert.equal(replayed.text(), 'none')
})

test('setSigned sends a value that getSigned accepts', async () => {
  const app = appWith({ secrets: [SECRET] })
  app.get('/', (ctx) => { cookiesOf(ctx).setSigned('sid', 'abc'); return 'ok' })
  const sent = String((await inject(app, { path: '/' })).headers[HttpHeader.SetCookie])
  const pair = sent.split(';')[0] ?? ''
  assert.equal(new CookieSigner([SECRET]).unsign('sid', decodeURIComponent(pair.slice('sid='.length))), 'abc')
})

test('getSigned without secrets throws a CookieError that names the secrets option', async () => {
  const app = appWith(undefined)
  let thrown: unknown
  app.get('/', (ctx) => {
    try { cookiesOf(ctx).getSigned('sid') } catch (error) { thrown = error }
    return 'ok'
  })
  await inject(app, { path: '/' })
  assert.ok(thrown instanceof CookieError)
  assert.match(thrown.message, /secrets/)
})

test('cookiesOf without the plugin throws a CookieError that names Cookies', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  let thrown: unknown
  app.get('/', (ctx) => {
    try { cookiesOf(ctx) } catch (error) { thrown = error }
    return 'ok'
  })
  await inject(app, { path: '/' })
  assert.ok(thrown instanceof CookieError)
  assert.match(thrown.message, /Cookies/)
})

test('a cookie set before the handler throws is sent with the error reply', async () => {
  const app = appWith(undefined)
  app.get('/', (ctx) => {
    cookiesOf(ctx).set('flash', 'x')
    throw new HttpError(HttpStatus.Forbidden, 'no')
  })
  const response = await inject(app, { path: '/' })
  assert.equal(response.status, HttpStatus.Forbidden)
  assert.equal(response.headers[HttpHeader.SetCookie], 'flash=x; Path=/; HttpOnly; Secure; SameSite=Lax')
})

test('a hostile cookie name or value from a handler is refused and sends no header', async () => {
  const app = appWith(undefined)
  app.get('/name', (ctx) => { cookiesOf(ctx).set('a\r\nSet-Cookie: x', '1'); return 'ok' })
  app.get('/value', (ctx) => { cookiesOf(ctx).set('a', 'b\r\nSet-Cookie: x=1'); return 'ok' })
  const name = await inject(app, { path: '/name' })
  const value = await inject(app, { path: '/value' })
  assert.equal(name.status, HttpStatus.InternalServerError)
  assert.equal(name.headers[HttpHeader.SetCookie], undefined)
  assert.equal(value.status, HttpStatus.OK)
  assert.equal(value.headers[HttpHeader.SetCookie], 'a=b%0D%0ASet-Cookie%3A%20x%3D1; Path=/; HttpOnly; Secure; SameSite=Lax')
})

test('a request without a Cookie header never parses one', async () => {
  const app = appWith(undefined)
  app.get('/', (ctx) => cookiesOf(ctx).get('a') ?? 'none')
  assert.equal((await inject(app, { path: '/' })).text(), 'none')
})

test('a weak secret is refused when the plugin is installed', () => {
  assert.throws(() => appWith({ secrets: ['short'] }), CookieError)
})

test('installing with a defaults path that holds ";" fails at install with a CookieError', () => {
  assert.throws(() => appWith({ defaults: { path: '/a;b' } }), CookieError)
})

test('installing in development with defaults of SameSite None fails at install with a CookieError', () => {
  assert.throws(() => appWith({ defaults: { sameSite: 'None' } }, true), CookieError)
})
