import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { HttpHeader, HttpMethod, HttpStatus, MediaType } from '../src/index.ts'
import { inject, type InjectResponse } from '../src/testing/index.ts'
import { Bytes } from '../src/support/text/units.ts'
import { BOUNDARY, filePart, multipartBody, multipartHeaders } from './helpers/multipart.ts'
import { present, record, text } from '../../../test-support/values.ts'

const TEST_SECRET = 'a-test-secret-of-at-least-32-bytes-long'
process.env.SESSION_SECRET = TEST_SECRET
const { default: app, createWebApp } = await import('../../../examples/web/app.ts')

const HTML_ACCEPT = { [HttpHeader.Accept]: `${MediaType.Html},*/*;q=0.8` }
const FORM_HEADERS = { [HttpHeader.ContentType]: MediaType.Form }
const PNG = 'image/png'
const PNG_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47])
const USER_NAME = 'ada'
const SETTINGS_PATH = '/settings'
const INDEX_MARKER = '<div id="app">'

const cookieOf = (response: InjectResponse): string => present(text(response.headers[HttpHeader.SetCookie]).split(';')[0])

const csrfOf = async (cookie?: string): Promise<{ token: string; cookie: string }> => {
  const response = await inject(app, { path: '/api/csrf', ...(cookie === undefined ? {} : { headers: { [HttpHeader.Cookie]: cookie } }) })
  return { token: text(record(response.json()).token), cookie: cookie ?? cookieOf(response) }
}

const withSession = (cookie: string, token: string, headers: Record<string, string> = {}): Record<string, string> =>
  ({ [HttpHeader.Cookie]: cookie, [HttpHeader.XCsrfToken]: token, ...headers })

test('a visitor logs in with a form, uploads an avatar, logs out and is then refused', async () => {
  const anonymous = await csrfOf()
  const login = await inject(app, { method: HttpMethod.POST, path: '/api/login', headers: withSession(anonymous.cookie, anonymous.token, FORM_HEADERS), body: `name=${USER_NAME}` })
  assert.equal(login.status, HttpStatus.OK, login.text())
  const sessionCookie = cookieOf(login)
  assert.notEqual(sessionCookie, anonymous.cookie)

  const me = await inject(app, { path: '/api/me', headers: { [HttpHeader.Cookie]: sessionCookie } })
  assert.equal(me.status, HttpStatus.OK)
  assert.equal(record(record(me.json()).me).subject, USER_NAME)

  const session = await csrfOf(sessionCookie)
  const upload = await inject(app, {
    method: HttpMethod.POST,
    path: '/api/avatar',
    headers: withSession(sessionCookie, session.token, multipartHeaders()),
    body: multipartBody([filePart('avatar', 'me.png', PNG_BYTES, PNG)], BOUNDARY)
  })
  assert.equal(upload.status, HttpStatus.Created, upload.text())
  assert.equal(record(upload.json()).size, PNG_BYTES.length)

  const logout = await inject(app, { method: HttpMethod.POST, path: '/api/logout', headers: withSession(sessionCookie, session.token) })
  assert.equal(logout.status, HttpStatus.NoContent)
  const after = await inject(app, { path: '/api/me', headers: { [HttpHeader.Cookie]: sessionCookie } })
  assert.equal(after.status, HttpStatus.Unauthorized)
})

test('an avatar that is not a PNG or a JPEG is refused', async () => {
  const anonymous = await csrfOf()
  const login = await inject(app, { method: HttpMethod.POST, path: '/api/login', headers: withSession(anonymous.cookie, anonymous.token, FORM_HEADERS), body: `name=${USER_NAME}` })
  const session = await csrfOf(cookieOf(login))
  const upload = await inject(app, {
    method: HttpMethod.POST,
    path: '/api/avatar',
    headers: withSession(session.cookie, session.token, multipartHeaders()),
    body: multipartBody([filePart('avatar', 'me.gif', 'GIF89a', 'image/gif')], BOUNDARY)
  })
  assert.equal(upload.status, HttpStatus.UnprocessableContent)
})

test('a login form posted without the CSRF token of a live session is refused', async () => {
  const anonymous = await csrfOf()
  const login = await inject(app, { method: HttpMethod.POST, path: '/api/login', headers: { [HttpHeader.Cookie]: anonymous.cookie, ...FORM_HEADERS }, body: `name=${USER_NAME}` })
  assert.equal(login.status, HttpStatus.Forbidden)
})

test('a page the single-page app routes on its own is answered with index.html', async () => {
  const response = await inject(app, { path: SETTINGS_PATH, headers: HTML_ACCEPT })
  assert.equal(response.status, HttpStatus.OK)
  assert.ok(response.text().includes(INDEX_MARKER))
})

test('the fingerprinted script is served and an unknown API path keeps its JSON 404', async () => {
  const script = await inject(app, { path: '/assets/app-3f9a1c2b.js?v=2' })
  assert.equal(script.status, HttpStatus.OK)
  const missing = await inject(app, { path: '/api/missing', headers: HTML_ACCEPT })
  assert.equal(missing.status, HttpStatus.NotFound)
})

const LOOPBACK = '127.0.0.1'
const { port } = await app.listen(0, LOOPBACK)
after(() => app.close())

// bodyLimit is enforced by the transport, which inject bypasses, so these two uploads travel over a real socket.
const loggedInUpload = async (size: number): Promise<Response> => {
  const anonymous = await csrfOf()
  const login = await inject(app, { method: HttpMethod.POST, path: '/api/login', headers: withSession(anonymous.cookie, anonymous.token, FORM_HEADERS), body: `name=${USER_NAME}` })
  const session = await csrfOf(cookieOf(login))
  return fetch(`http://${LOOPBACK}:${port}/api/avatar`, {
    method: HttpMethod.POST,
    headers: withSession(session.cookie, session.token, multipartHeaders()),
    body: multipartBody([filePart('avatar', 'me.png', Buffer.alloc(size, 1), PNG)], BOUNDARY)
  })
}

const statusOfDeclaredBody = (declaredBytes: number, headers: Record<string, string>): Promise<number> =>
  new Promise((resolve, reject) => {
    const request = http.request({ host: LOOPBACK, port, method: HttpMethod.POST, path: '/api/avatar', headers: { ...headers, [HttpHeader.ContentLength]: String(declaredBytes) } }, (response) => {
      request.destroy()
      resolve(response.statusCode ?? 0)
    })
    request.on('error', reject)
    request.flushHeaders()
  })

test('an avatar of 6 MiB is refused from its declared length, before any of it is read', async () => {
  const anonymous = await csrfOf()
  const login = await inject(app, { method: HttpMethod.POST, path: '/api/login', headers: withSession(anonymous.cookie, anonymous.token, FORM_HEADERS), body: `name=${USER_NAME}` })
  const session = await csrfOf(cookieOf(login))
  const status = await statusOfDeclaredBody(6 * Bytes.MiB, withSession(session.cookie, session.token, multipartHeaders()))
  assert.equal(status, HttpStatus.ContentTooLarge)
})

test('an avatar of 5 MiB is accepted', async () => {
  const upload = await loggedInUpload(5 * Bytes.MiB)
  assert.equal(upload.status, HttpStatus.Created, await upload.text())
})

test('outside development the example refuses to start without a session secret', () => {
  assert.throws(() => createWebApp({ dev: false, env: {} }), /SESSION_SECRET/)
})

test('in development the example starts without a session secret', () => {
  assert.doesNotThrow(() => createWebApp({ dev: true, env: {} }))
})
