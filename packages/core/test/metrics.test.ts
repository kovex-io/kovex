import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { systemRuntime } from '../src/support/runtime/runtime.ts'
import { createMetrics, Metrics, MetricName, UNMATCHED_ROUTE, type ProcessSample } from '../src/plugins/metrics/metrics.ts'
import { TraceStateKey } from '../src/support/http/trace-context.ts'
import { HttpHeader } from '../src/support/http/http-header.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { HttpStatus } from '../src/support/http/status.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { JSON_FORMAT } from '../src/support/logging/log-format.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'
import { RateLimit } from '../src/plugins/rate-limit/rate-limit.ts'
import { Auth, createApiKeyStrategy } from '../src/plugins/auth/auth.ts'
import { Docs } from '../src/plugins/docs/docs.ts'
import type { OpenApiDocument } from '../src/openapi/document.ts'

const SCRAPE_PATH = '/metrics'
const MILLIS_PER_SECOND = 1000
const SLOW_REQUEST_MS = 300
const FIXED_SAMPLE: ProcessSample = { residentMemoryBytes: 123456, eventLoopLagSeconds: 0.25 }
const VALID_TRACEPARENT = '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01'
const TRACE_ID = '0af7651916cd43dd8448eb211c80319c'
const INVALID_TRACEPARENTS = [
  'garbage',
  '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331',
  '00-00000000000000000000000000000000-b7ad6b7169203331-01',
  '00-0af7651916cd43dd8448eb211c80319c-0000000000000000-01',
  'ff-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
  '00-0AF7651916CD43DD8448EB211C80319C-b7ad6b7169203331-01'
]

const quiet = () => createLogger({ level: 'silent' })

const handlers = new WeakMap<Kovex, ReturnType<Kovex['handler']>>()

function handlerOf(app: Kovex): ReturnType<Kovex['handler']> {
  const existing = handlers.get(app)
  if (existing !== undefined) return existing
  const built = app.handler()
  handlers.set(app, built)
  return built
}

async function call(app: Kovex, target: string, headers?: Record<string, string>, method: string = HttpMethod.GET): Promise<RecordingResponder> {
  const responder = new RecordingResponder()
  await handlerOf(app)(rawRequest({ method, target, headers }), responder)
  return responder
}

const scrape = async (app: Kovex): Promise<string> => String((await call(app, SCRAPE_PATH)).body)

function appWith(plugin = Metrics, config?: Parameters<typeof Metrics.install>[1]): Kovex {
  const app = new Kovex({ logger: quiet(), handleSignals: false })
  app.install(plugin, config)
  app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
  return app
}

describe('Metrics output', () => {
  test('serves Prometheus text with the right content type', async () => {
    const res = await call(appWith(), SCRAPE_PATH)
    assert.equal(res.status, HttpStatus.OK)
    assert.match(String(res.headers[HttpHeader.ContentType]), /^text\/plain; version=0\.0\.4/)
  })

  test('the counter counts requests by method, route and status', async () => {
    const app = appWith()
    await call(app, '/users/1')
    await call(app, '/users/2')
    const text = await scrape(app)
    assert.match(text, /^# TYPE http_requests_total counter$/m)
    assert.match(text, /^http_requests_total\{method="GET",route="\/users\/:id",status="200"\} 2$/m)
  })

  test('two paths on one route pattern share one label', async () => {
    const app = appWith()
    await call(app, '/users/1')
    await call(app, '/users/999')
    const routes = (await scrape(app)).match(/route="[^"]*"/g) ?? []
    assert.deepEqual([...new Set(routes)], ['route="/users/:id"'])
  })

  test('an unmatched path uses one fixed label, never the raw path', async () => {
    const app = appWith()
    await call(app, '/no/such/thing/1')
    await call(app, '/no/such/thing/2')
    const text = await scrape(app)
    assert.match(text, new RegExp(`^http_requests_total\\{method="GET",route="${UNMATCHED_ROUTE}",status="404"\\} 2$`, 'm'))
    assert.equal(text.includes('/no/such'), false)
  })

  test('an unknown method collapses into one label', async () => {
    const app = appWith()
    await call(app, '/users/1', undefined, 'BREW')
    assert.equal((await scrape(app)).includes('BREW'), false)
  })

  test('the scrape itself is not counted', async () => {
    const app = appWith()
    await scrape(app)
    assert.equal((await scrape(app)).includes(SCRAPE_PATH), false)
  })

  test('a custom path is used', async () => {
    const app = appWith(Metrics, { path: '/stats' })
    assert.equal((await call(app, '/stats')).status, HttpStatus.OK)
    assert.equal((await call(app, SCRAPE_PATH)).status, HttpStatus.NotFound)
  })
})

describe('Metrics histogram', () => {
  function timed(): Kovex {
    let now = 0
    const clock = (): number => now
    const app = new Kovex({ logger: quiet(), handleSignals: false, runtime: { ...systemRuntime, monotonic: clock } })
    app.install(createMetrics({ startProcessSampler: () => () => FIXED_SAMPLE }), { buckets: [0.1, 0.5] })
    app.get('/slow', () => { now += SLOW_REQUEST_MS; return 'ok' })
    return app
  }

  test('buckets are cumulative and carry sum and count', async () => {
    const app = timed()
    await call(app, '/slow')
    const text = await scrape(app)
    const labels = 'method="GET",route="/slow",status="200"'
    assert.match(text, /^# TYPE http_request_duration_seconds histogram$/m)
    assert.match(text, new RegExp(`^http_request_duration_seconds_bucket\\{${labels},le="0.1"\\} 0$`, 'm'))
    assert.match(text, new RegExp(`^http_request_duration_seconds_bucket\\{${labels},le="0.5"\\} 1$`, 'm'))
    assert.match(text, new RegExp(`^http_request_duration_seconds_bucket\\{${labels},le="\\+Inf"\\} 1$`, 'm'))
    assert.match(text, new RegExp(`^http_request_duration_seconds_sum\\{${labels}\\} ${SLOW_REQUEST_MS / MILLIS_PER_SECOND}$`, 'm'))
    assert.match(text, new RegExp(`^http_request_duration_seconds_count\\{${labels}\\} 1$`, 'm'))
  })

  test('default buckets are used when none are configured', async () => {
    const app = appWith()
    await call(app, '/users/1')
    assert.match(await scrape(app), /http_request_duration_seconds_bucket\{[^}]*le="0.005"\}/)
  })
})

describe('Metrics gauges', () => {
  test('in-flight counts a request that has not finished', async () => {
    const app = new Kovex({ logger: quiet(), handleSignals: false })
    app.install(Metrics)
    let release: () => void = () => {}
    app.get('/hang', () => new Promise<string>((resolve) => { release = () => resolve('done') }))
    const pending = call(app, '/hang')
    assert.match(await scrape(app), /^http_requests_in_flight 1$/m)
    release()
    await pending
    assert.match(await scrape(app), /^http_requests_in_flight 0$/m)
  })

  test('process gauges appear only with includeProcess', async () => {
    const plugin = createMetrics({ startProcessSampler: () => () => FIXED_SAMPLE })
    const off = await scrape(appWith(plugin))
    assert.equal(off.includes(MetricName.ResidentMemory), false)
    const on = await scrape(appWith(plugin, { includeProcess: true }))
    assert.match(on, /^process_resident_memory_bytes 123456$/m)
    assert.match(on, /^nodejs_eventloop_lag_seconds 0.25$/m)
  })
})

describe('Metrics trace context', () => {
  test('a valid traceparent is stored on ctx.state.trace', async () => {
    const app = new Kovex({ logger: quiet(), handleSignals: false })
    app.install(Metrics)
    app.get('/t', (ctx) => ({ trace: ctx.state[TraceStateKey] }))
    const res = await call(app, '/t', { traceparent: VALID_TRACEPARENT })
    const trace = JSON.parse(String(res.body)).trace
    assert.equal(trace.traceId, TRACE_ID)
    assert.equal(trace.traceparent, VALID_TRACEPARENT)
  })

  for (const header of INVALID_TRACEPARENTS) {
    test(`an invalid traceparent is ignored: ${header}`, async () => {
      const app = new Kovex({ logger: quiet(), handleSignals: false })
      app.install(Metrics)
      app.get('/t', (ctx) => ({ has: TraceStateKey in ctx.state }))
      const res = await call(app, '/t', { traceparent: header })
      assert.deepEqual(JSON.parse(String(res.body)), { has: false })
    })
  }

  test('log lines for the request carry the trace id', async () => {
    const lines: string[] = []
    const logger = createLogger({ level: 'info', write: (line) => lines.push(line), format: JSON_FORMAT })
    const app = new Kovex({ logger, handleSignals: false, logRequests: true })
    app.install(Metrics)
    app.get('/t', () => 'ok')
    await call(app, '/t', { traceparent: VALID_TRACEPARENT })
    assert.equal(lines.some((line) => line.includes(TRACE_ID)), true)
  })

  test('a setup-phase log installed after Metrics carries the trace id', async () => {
    const lines: string[] = []
    const logger = createLogger({ level: 'info', write: (line) => lines.push(line), format: JSON_FORMAT })
    const app = new Kovex({ logger, handleSignals: false, logRequests: false })
    app.install(Metrics)
    app.intercept('setup', (ctx, next) => { ctx.log.info('early'); return next() })
    app.get('/t', () => 'ok')
    await call(app, '/t', { traceparent: VALID_TRACEPARENT })
    assert.equal(lines.some((line) => line.includes('early') && line.includes(TRACE_ID)), true)
  })

  test('a setup-phase log without a traceparent works and has no trace id', async () => {
    const lines: string[] = []
    const logger = createLogger({ level: 'info', write: (line) => lines.push(line), format: JSON_FORMAT })
    const app = new Kovex({ logger, handleSignals: false, logRequests: false })
    app.install(Metrics)
    app.intercept('setup', (ctx, next) => { ctx.log.info('early'); return next() })
    app.get('/t', () => 'ok')
    await call(app, '/t')
    assert.equal(lines.some((line) => line.includes('early') && !line.includes('traceId')), true)
  })
})

const SCRAPE_KEY = 'key-for-the-scraper-0123456789'
const API_KEY_HEADER = 'x-api-key'
const SCRAPE_LIMIT = 2

function bareApp(): Kovex {
  return new Kovex({ logger: quiet(), handleSignals: false })
}

describe('Metrics scrape endpoint', () => {
  test('RateLimit applies to the scrape endpoint', async () => {
    const app = bareApp()
    app.install(Metrics)
    app.install(RateLimit, { max: SCRAPE_LIMIT, windowMs: 60_000 })
    const statuses: number[] = []
    for (let i = 0; i <= SCRAPE_LIMIT; i++) statuses.push((await call(app, SCRAPE_PATH)).status)
    assert.deepEqual(statuses, [HttpStatus.OK, HttpStatus.OK, HttpStatus.TooManyRequests])
  })

  test('Metrics { auth: true } refuses a scrape without a credential', async () => {
    const app = bareApp()
    app.install(Auth, { strategies: [createApiKeyStrategy(new Map([[SCRAPE_KEY, { subject: 'scraper', claims: {} }]]))] })
    app.install(Metrics, { auth: true })
    assert.equal((await call(app, SCRAPE_PATH)).status, HttpStatus.Unauthorized)
    assert.equal((await call(app, SCRAPE_PATH, { [API_KEY_HEADER]: SCRAPE_KEY })).status, HttpStatus.OK)
  })

  test('Metrics { auth: true } without Auth refuses to start', () => {
    const app = bareApp()
    app.install(Metrics, { auth: true })
    assert.throws(() => app.handler(), /GET \/metrics requires auth but nothing provides "auth"/)
  })

  test('without auth: true an installed Auth leaves the scrape open', async () => {
    const app = bareApp()
    app.install(Auth, { strategies: [createApiKeyStrategy(new Map([[SCRAPE_KEY, { subject: 'scraper', claims: {} }]]))] })
    app.install(Metrics)
    assert.equal((await call(app, SCRAPE_PATH)).status, HttpStatus.OK)
  })

  test('a scrape is not counted in the request metrics', async () => {
    const app = appWith()
    await scrape(app)
    await call(app, SCRAPE_PATH, undefined, HttpMethod.HEAD)
    assert.doesNotMatch(await scrape(app), /route="\/metrics"/)
  })

  test('the scrape route is absent from the OpenAPI document', async () => {
    const app = appWith()
    app.install(Docs, { enabled: true, info: { title: 'T', version: '1' } })
    const document: OpenApiDocument = JSON.parse(String((await call(app, '/openapi.json')).body))
    assert.deepEqual(Object.keys(document.paths), ['/users/{id}'])
  })

  test('a user route on the scrape path is refused as a duplicate', () => {
    const app = appWith()
    assert.throws(() => app.get(SCRAPE_PATH, () => 'mine'), /Duplicate route: GET \/metrics/)
  })
})
