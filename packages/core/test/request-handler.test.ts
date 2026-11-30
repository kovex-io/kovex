import { LoggerAccessLog } from '../src/app/request/access-log.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { RequestHandler, type RouteEntry } from '../src/app/request/request-handler.ts'
import type { Interceptor, InterceptorEntry } from '../src/app/request/pipeline.ts'
import { RouteTable } from '../src/routing/route-table.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { HttpError } from '../src/support/errors/errors.ts'
import { Reply } from '../src/context/reply.ts'
import type { Responder, ResponseHeaders } from '../src/http/transport.ts'
import type { ReplyBody } from '../src/context/reply.ts'
import { first, record, ofWrongType } from '../../../test-support/values.ts'
import { rawRequest } from './helpers/raw-http.ts'

function build(opts: { dev?: boolean; interceptors?: readonly InterceptorEntry[]; sendReturns?: number } = {}) {
  const routes = new RouteTable<RouteEntry>()
  const lines: Record<string, unknown>[] = []
  const log = createLogger({ format: 'json', write: (l) => lines.push(record(JSON.parse(l))) })
  const handler = new RequestHandler({
    routes, interceptors: opts.interceptors ?? [], log, dev: opts.dev ?? false,
    accessLog: new LoggerAccessLog(() => 0),
  })
  const add = (method: string, pattern: string, fn: RouteEntry['handler'], meta = {}) =>
    routes.add(method, pattern, { handler: fn, method, pattern, meta }, meta)
  const dispatch = (method: string, target: string, headers: Record<string, string> = {}) => {
    const h: Record<string, string> = Object.create(null)
    Object.assign(h, { host: 'x', ...headers })
    const raw = rawRequest({ method, target, headers: h, remoteAddress: '9.9.9.9' })
    const sent: { status: number; headers: ResponseHeaders; body: ReplyBody | undefined }[] = []
    const res: Responder = {
      sent: false,
      send: (status, headers, body) => { sent.push({ status, headers: headers ?? {}, body }); return opts.sendReturns ?? status }
    }
    return { sent, settled: handler.handle(raw, res) }
  }
  const call = async (method: string, target: string, headers: Record<string, string> = {}) => {
    const { sent, settled } = dispatch(method, target, headers)
    await settled
    return { sent, first: first(sent) }
  }
  return { add, call, dispatch, lines }
}

test('routes to a handler, converts the value and sets x-request-id', async () => {
  const t = build()
  t.add('GET', '/a/:id', (c) => ({ id: c.params['id'] }))
  const { first } = await t.call('GET', '/a/5', { 'x-request-id': 'rid-1' })
  assert.equal(first.status, 200)
  assert.equal(first.body, '{"id":"5"}')
  assert.equal(first.headers['x-request-id'], 'rid-1')
})

test('404 and 405 become problem+json with Allow', async () => {
  const t = build()
  t.add('GET', '/a', () => 'x')
  const nf = (await t.call('GET', '/zzz')).first
  assert.equal(nf.status, 404)
  assert.equal(nf.headers['content-type'], 'application/problem+json')
  const na = (await t.call('PUT', '/a')).first
  assert.equal(na.status, 405)
  assert.equal(na.headers['allow'], 'GET, HEAD')
})

test('a throwing handler is an opaque 500 in production and detailed in dev', async () => {
  const prod = build(); prod.add('GET', '/b', () => { throw new Error('secret') })
  const p = (await prod.call('GET', '/b')).first
  assert.equal(p.status, 500)
  assert.doesNotMatch(String(p.body), /secret/)
  const dev = build({ dev: true }); dev.add('GET', '/b', () => { throw new Error('secret') })
  assert.match(String((await dev.call('GET', '/b')).first.body), /secret/)
})

test('HttpError keeps its status', async () => {
  const t = build(); t.add('GET', '/t', () => { throw new HttpError(418, 'teapot') })
  assert.equal((await t.call('GET', '/t')).first.status, 418)
})

test('an interceptor returning a non-Reply is a logged 500', async () => {
  const t = build({ interceptors: [{ phase: 'security', seq: 0, fn: ofWrongType<Interceptor>(async () => undefined) }] })
  t.add('GET', '/n', () => 'x')
  const { first } = await t.call('GET', '/n')
  assert.equal(first.status, 500)
  assert.ok(t.lines.some((l) => l.level === 'error'))
})

test('an interceptor that throws is converted to a problem response', async () => {
  const t = build({ interceptors: [{ phase: 'security', seq: 0, fn: async () => { throw new HttpError(403, 'no') } }] })
  t.add('GET', '/n', () => 'x')
  assert.equal((await t.call('GET', '/n')).first.status, 403)
})

test('the access log records the status the transport actually sent', async () => {
  const t = build({ sendReturns: 500 })
  t.add('GET', '/ok', () => new Reply(200, {}, 'x'))
  await t.call('GET', '/ok')
  const access = t.lines.filter((l) => l.msg === 'request')
  assert.equal(access.length, 1)
  assert.equal(first(access).status, 500)
  assert.equal(first(access).path, '/ok')
})

const REQUEST_ID = 'rid-same'

test('a handler that throws synchronously gets the same error reply as one that rejects', async () => {
  const syncThrow = build(); syncThrow.add('GET', '/f', () => { throw new Error('boom') })
  const rejects = build(); rejects.add('GET', '/f', async () => { throw new Error('boom') })
  const thrown = (await syncThrow.call('GET', '/f', { 'x-request-id': REQUEST_ID })).first
  const rejected = (await rejects.call('GET', '/f', { 'x-request-id': REQUEST_ID })).first
  assert.equal(thrown.status, 500)
  assert.equal(thrown.headers['content-type'], 'application/problem+json')
  assert.deepEqual(thrown, rejected)
  const errorsOf = (lines: Record<string, unknown>[]) => lines.filter((l) => l.level === 'error').map((l) => l.msg)
  assert.equal(errorsOf(syncThrow.lines).length, 1)
  assert.deepEqual(errorsOf(syncThrow.lines), errorsOf(rejects.lines))
})

test('a handler returning a custom thenable is awaited', async () => {
  const t = build()
  t.add('GET', '/t', () => ({ then(resolve: (value: unknown) => void) { resolve({ id: 1 }) } }))
  const { first } = await t.call('GET', '/t')
  assert.equal(first.status, 200)
  assert.equal(first.body, '{"id":1}')
})

test('an outer interceptor adds a header after next() when the handler is synchronous', async () => {
  const outer: Interceptor = async (_c, next) => { const reply = await next(); reply.headers['x-outer'] = '1'; return reply }
  const t = build({ interceptors: [{ phase: 'monitoring', seq: 0, fn: outer }] })
  t.add('GET', '/s', () => 'x')
  const { first } = await t.call('GET', '/s')
  assert.equal(first.status, 200)
  assert.equal(first.headers['x-outer'], '1')
})

test('the synchronous path sets x-request-id and finishes the access log once', async () => {
  const t = build()
  t.add('GET', '/s', () => 'x')
  const { sent, settled } = t.dispatch('GET', '/s', { 'x-request-id': REQUEST_ID })
  assert.equal(sent.length, 1)
  assert.equal(first(sent).headers['x-request-id'], REQUEST_ID)
  assert.equal(t.lines.filter((l) => l.msg === 'request').length, 1)
  await settled
  assert.equal(sent.length, 1)
  assert.equal(t.lines.filter((l) => l.msg === 'request').length, 1)
})
