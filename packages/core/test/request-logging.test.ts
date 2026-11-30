import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { resolveLogRequests, REQUEST_LOGGING_DEFAULT_IN_PRODUCTION } from '../src/app/request/request-logging.ts'
import { RequestHandler, type RouteEntry } from '../src/app/request/request-handler.ts'
import { LoggerAccessLog, NoAccessLog } from '../src/app/request/access-log.ts'
import { RouteTable } from '../src/routing/route-table.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import type { Fields, Logger } from '../src/support/logging/logger.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'

describe('resolveLogRequests', () => {
  const table: Array<{ env: string | undefined; option: boolean | undefined; dev: boolean; expected: boolean }> = [
    // env == 'on' overrides everything
    { env: 'on', option: true, dev: true, expected: true },
    { env: 'on', option: false, dev: true, expected: true },
    { env: 'on', option: undefined, dev: false, expected: true },
    // env == 'off' overrides everything
    { env: 'off', option: true, dev: true, expected: false },
    { env: 'off', option: false, dev: true, expected: false },
    { env: 'off', option: undefined, dev: true, expected: false },
    // invalid env is ignored, option takes precedence next
    { env: 'maybe', option: true, dev: false, expected: true },
    { env: 'maybe', option: false, dev: true, expected: false },
    // option takes precedence over dev/prod default when env is undefined/invalid
    { env: undefined, option: true, dev: false, expected: true },
    { env: undefined, option: false, dev: true, expected: false },
    // default uses dev when env and option are undefined
    { env: undefined, option: undefined, dev: true, expected: true },
    { env: undefined, option: undefined, dev: false, expected: REQUEST_LOGGING_DEFAULT_IN_PRODUCTION },
  ]

  for (const row of table) {
    test(`env=${String(row.env)}, option=${String(row.option)}, dev=${row.dev} -> ${row.expected}`, () => {
      assert.equal(resolveLogRequests({ env: row.env, option: row.option, dev: row.dev }), row.expected)
    })
  }
})

interface LoggedEvent {
  readonly event: string
  readonly data: Fields | undefined
}

function recordingLogger(events: LoggedEvent[]): Logger {
  const logger: Logger = {
    info: (event, data) => {
      events.push({ event, data })
    },
    warn: () => {},
    error: () => {},
    debug: () => {},
    child: () => logger
  }
  return logger
}

function routesWithPing(): RouteTable<RouteEntry> {
  const routes = new RouteTable<RouteEntry>()
  routes.add(HttpMethod.GET, '/test', { handler: () => 'ok', method: HttpMethod.GET, pattern: '/test', meta: {} }, {})
  return routes
}

describe('RequestHandler logging behavior', () => {
  test('a request line is written when the access log is on', async () => {
    const events: LoggedEvent[] = []
    const handler = new RequestHandler({
      routes: routesWithPing(),
      interceptors: [],
      log: recordingLogger(events),
      dev: true,
      accessLog: new LoggerAccessLog(() => 0)
    })
    await handler.handle(rawRequest({ method: HttpMethod.GET, target: '/test' }), new RecordingResponder())
    assert.equal(events.some((e) => e.event === LogEvent.Request), true)
  })

  test('no request line is written when the access log is off', async () => {
    const events: LoggedEvent[] = []
    const handler = new RequestHandler({
      routes: routesWithPing(),
      interceptors: [],
      log: recordingLogger(events),
      dev: true,
      accessLog: NoAccessLog
    })
    await handler.handle(rawRequest({ method: HttpMethod.GET, target: '/test' }), new RecordingResponder())
    assert.equal(events.some((e) => e.event === LogEvent.Request), false)
  })
})
