import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { Health, createHealth, createEventLoopSensor, HealthDefaults, RETRY_AFTER_SECONDS, UNAVAILABLE_BODY, type LoadSensor } from '../src/plugins/health/health.ts'
import { HttpHeader } from '../src/support/http/http-header.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { HttpStatus } from '../src/support/http/status.ts'
import { createLogger, type Fields, type Logger } from '../src/support/logging/logger.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'
import type { Transport } from '../src/http/transport.ts'

const SECRET_CHECK_NAME = 'database-primary'
const OVER_THRESHOLD_MS = HealthDefaults.MaxEventLoopDelayMs + 1
const UNDER_THRESHOLD_MS = 1

const newApp = (): Kovex => new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })

const sensorAt = (delay: () => number): LoadSensor => ({ p99DelayMs: delay })

async function call(app: Kovex, target: string): Promise<RecordingResponder> {
  const responder = new RecordingResponder()
  await app.handler()(rawRequest({ method: HttpMethod.GET, target }), responder)
  return responder
}

describe('Health liveness and readiness', () => {
  test('/health answers 200 ok', async () => {
    const app = newApp().install(Health, { sensor: sensorAt(() => UNDER_THRESHOLD_MS) })
    const res = await call(app, HealthDefaults.Liveness)
    assert.equal(res.status, HttpStatus.OK)
    assert.deepEqual(JSON.parse(String(res.body)), { status: 'ok' })
  })

  test('/ready answers 200 before shutdown and 503 once close() starts', async () => {
    const app = newApp().install(Health, { sensor: sensorAt(() => UNDER_THRESHOLD_MS) })
    const handler = app.handler()
    const ask = async (): Promise<RecordingResponder> => {
      const res = new RecordingResponder()
      await handler(rawRequest({ method: HttpMethod.GET, target: HealthDefaults.Readiness }), res)
      return res
    }
    assert.equal((await ask()).status, HttpStatus.OK)
    const closing = app.close()
    const after = await ask()
    await closing
    assert.equal(after.status, HttpStatus.ServiceUnavailable)
    assert.equal(after.headers[HttpHeader.RetryAfter], RETRY_AFTER_SECONDS)
    assert.deepEqual(JSON.parse(String(after.body)), JSON.parse(UNAVAILABLE_BODY))
  })

  test('a failing check yields 503 without naming the check', async () => {
    const app = newApp().install(Health, {
      checks: [{ name: SECRET_CHECK_NAME, check: async () => false }],
      sensor: sensorAt(() => UNDER_THRESHOLD_MS)
    })
    const res = await call(app, HealthDefaults.Readiness)
    assert.equal(res.status, HttpStatus.ServiceUnavailable)
    assert.ok(!String(res.body).includes(SECRET_CHECK_NAME))
    assert.deepEqual(JSON.parse(String(res.body)), JSON.parse(UNAVAILABLE_BODY))
  })

  test('a check that throws counts as failing', async () => {
    const app = newApp().install(Health, {
      checks: [{ name: SECRET_CHECK_NAME, check: () => { throw new Error('boom') } }],
      sensor: sensorAt(() => UNDER_THRESHOLD_MS)
    })
    assert.equal((await call(app, HealthDefaults.Readiness)).status, HttpStatus.ServiceUnavailable)
  })

  test('a throwing readiness check is logged with its cause', async () => {
    const entries: Array<{ msg: string; fields: Fields | undefined }> = []
    const logger: Logger = {
      debug: () => {}, info: () => {}, error: () => {},
      warn: (msg, fields) => { entries.push({ msg, fields }) },
      child: () => logger
    }
    const app = new Kovex({ logger, handleSignals: false }).install(Health, {
      checks: [
        { name: 'cache', check: () => true },
        { name: SECRET_CHECK_NAME, check: () => { throw new Error('db down') } }
      ],
      sensor: sensorAt(() => UNDER_THRESHOLD_MS)
    })
    const res = await call(app, HealthDefaults.Readiness)
    assert.equal(res.status, HttpStatus.ServiceUnavailable)
    const failures = entries.filter((entry) => entry.msg === LogEvent.HealthCheckFailed)
    assert.equal(failures.length, 1)
    const err = failures[0]?.fields?.err
    assert.ok(err instanceof Error)
    assert.equal(err.message, 'db down')
    assert.equal(failures[0]?.fields?.check, SECRET_CHECK_NAME)
  })

  test('custom paths are honoured', async () => {
    const app = newApp().install(Health, { liveness: '/live', readiness: '/ready', sensor: sensorAt(() => UNDER_THRESHOLD_MS) })
    const handler = app.handler()
    for (const target of ['/live', '/ready']) {
      const res = new RecordingResponder()
      await handler(rawRequest({ method: HttpMethod.GET, target }), res)
      assert.equal(res.status, HttpStatus.OK)
    }
  })
})

describe('Health paths', () => {
  test('a liveness path configured with a trailing slash answers like the path without it', async () => {
    const app = newApp().install(Health, { liveness: '/healthz/', sensor: sensorAt(() => OVER_THRESHOLD_MS) })
    assert.equal((await call(app, '/healthz')).status, HttpStatus.OK)
  })
})

describe('Health load shedding', () => {
  test('a sensor above the threshold sheds normal routes; health routes still answer', async () => {
    let delay = OVER_THRESHOLD_MS
    const app = newApp().install(Health, { sensor: sensorAt(() => delay) })
    app.get('/work', () => 'done')
    const handler = app.handler()
    const ask = async (target: string): Promise<RecordingResponder> => {
      const res = new RecordingResponder()
      await handler(rawRequest({ method: HttpMethod.GET, target }), res)
      return res
    }
    const shed = await ask('/work')
    assert.equal(shed.status, HttpStatus.ServiceUnavailable)
    assert.equal(shed.headers[HttpHeader.RetryAfter], RETRY_AFTER_SECONDS)
    assert.equal((await ask(HealthDefaults.Liveness)).status, HttpStatus.OK)
    assert.equal((await ask(HealthDefaults.Readiness)).status, HttpStatus.ServiceUnavailable)
    delay = UNDER_THRESHOLD_MS
    assert.equal((await ask('/work')).status, HttpStatus.OK)
    assert.equal((await ask(HealthDefaults.Readiness)).status, HttpStatus.OK)
  })

  test('maxEventLoopDelayMs overrides the default threshold', async () => {
    const app = newApp().install(Health, { maxEventLoopDelayMs: UNDER_THRESHOLD_MS, sensor: sensorAt(() => UNDER_THRESHOLD_MS + 1) })
    app.get('/work', () => 'done')
    assert.equal((await call(app, '/work')).status, HttpStatus.ServiceUnavailable)
  })
})

describe('default event loop sensor', () => {
  test('is created only when no sensor is injected', async () => {
    let created = 0
    const factory = (): LoadSensor => { created++; return sensorAt(() => UNDER_THRESHOLD_MS) }
    const LazyHealth = createHealth(factory)
    newApp().install(LazyHealth, { sensor: sensorAt(() => UNDER_THRESHOLD_MS) })
    assert.equal(created, 0)
    newApp().install(createHealth(factory))
    assert.equal(created, 1)
  })

  test('createEventLoopSensor reports a finite non-negative delay', () => {
    const sensor = createEventLoopSensor(() => 0)
    assert.ok(sensor.p99DelayMs() >= 0)
    assert.ok(Number.isFinite(sensor.p99DelayMs()))
  })
})

test('a transport is closed after onShutdown listeners ran', async () => {
  const order: string[] = []
  const transport: Transport = {
    listen: async () => ({ port: 1, address: '127.0.0.1' }),
    close: async () => { order.push('transport') }
  }
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false, banner: false, transport: () => transport })
  app.onShutdown(() => order.push('hook'))
  await app.listen(0)
  await app.close()
  assert.deepEqual(order, ['hook', 'transport'])
})
