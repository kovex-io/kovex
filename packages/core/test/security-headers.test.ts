import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { Docs } from '../src/plugins/docs/docs.ts'
import { Reply } from '../src/context/reply.ts'
import { HttpStatus } from '../src/support/http/status.ts'
import { ContentType } from '../src/support/http/media-type.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'
import { SecurityHeaders, type SecurityHeadersConfig } from '../src/plugins/security-headers/security-headers.ts'

const HSTS_VALUE = 'max-age=31536000; includeSubDomains'
const CSP_VALUE = "default-src 'self'"
const HANDLER_REFERRER = 'strict-origin'

async function start(config?: SecurityHeadersConfig) {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(SecurityHeaders, config)
  app.install(Docs, { info: { title: 'T', version: '1' } })
  app.get('/ok', () => 'fine')
  app.get('/own', () => new Reply(HttpStatus.OK, { 'content-type': ContentType.Text, 'referrer-policy': HANDLER_REFERRER }, 'x'))
  const { port } = await app.listen(0)
  return { get: (path: string) => fetch(`http://127.0.0.1:${port}${path}`), stop: () => app.close() }
}

function assertDefaults(r: Response): void {
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer')
  assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin')
  assert.equal(r.headers.get('strict-transport-security'), null)
  assert.equal(r.headers.get('content-security-policy'), null)
}

const MIXED_CASE_HEADERS = { 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': HANDLER_REFERRER }

async function mixedCaseReplyHeaders(): Promise<Array<[string, string]>> {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(SecurityHeaders)
  app.get('/mixed', () => new Reply(HttpStatus.OK, { ...MIXED_CASE_HEADERS }, 'x'))
  const responder = new RecordingResponder()
  await app.handler()(rawRequest({ method: 'GET', target: '/mixed' }), responder)
  return Object.entries(responder.headers).map(([name, value]) => [name.toLowerCase(), String(value)])
}

for (const [name, value] of Object.entries(MIXED_CASE_HEADERS)) {
  test(`${name} set by the handler in another letter case is not duplicated`, async () => {
    const sent = (await mixedCaseReplyHeaders()).filter(([sentName]) => sentName === name.toLowerCase())
    assert.deepEqual(sent, [[name.toLowerCase(), value]])
  })
}

test('defaults appear on a 200 reply', async () => {
  const s = await start()
  const r = await s.get('/ok')
  assert.equal(r.status, 200)
  assertDefaults(r)
  await s.stop()
})

test('defaults appear on an error reply', async () => {
  const s = await start()
  const r = await s.get('/missing')
  assert.equal(r.status, 404)
  assertDefaults(r)
  await s.stop()
})

test('configured values are sent', async () => {
  const s = await start({ strictTransportSecurity: HSTS_VALUE, contentSecurityPolicy: CSP_VALUE, frameOptions: 'SAMEORIGIN', referrerPolicy: HANDLER_REFERRER })
  const r = await s.get('/ok')
  assert.equal(r.headers.get('strict-transport-security'), HSTS_VALUE)
  assert.equal(r.headers.get('content-security-policy'), CSP_VALUE)
  assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN')
  assert.equal(r.headers.get('referrer-policy'), HANDLER_REFERRER)
  await s.stop()
})

test('a header set by the handler is never overwritten', async () => {
  const s = await start()
  const r = await s.get('/own')
  assert.equal(r.headers.get('referrer-policy'), HANDLER_REFERRER)
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  await s.stop()
})

test('the Swagger UI page still loads', async () => {
  const s = await start()
  const r = await s.get('/docs')
  assert.equal(r.status, 200)
  assert.match(await r.text(), /swagger/i)
  await s.stop()
})
