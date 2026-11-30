import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { LoggerAccessLog, NoAccessLog, type AccessLog } from '../src/app/request/access-log.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { Ctx, defaultCtxTools } from '../src/context/ctx.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { REQUEST_LOGGING_DEFAULT_IN_PRODUCTION, resolveLogRequests } from '../src/app/request/request-logging.ts'
import { rawRequest } from './helpers/raw-http.ts'

interface Harness {
  readonly log: AccessLog
  readonly ctx: Ctx
  readonly lines: string[]
}

// The context's logger writes into `lines`, so a test can see whether the access log wrote anything.
function harness(log: AccessLog): Harness {
  const lines: string[] = []
  const logger = createLogger({ format: 'json', color: false, write: (line) => lines.push(line) })
  const ctx = new Ctx(rawRequest({ method: HttpMethod.GET, target: '/a' }), Object.freeze({}), logger, { method: HttpMethod.GET, pattern: '/a', meta: {} }, { ...defaultCtxTools, converters: [] })
  return { log, ctx, lines }
}

const REQUEST_LINE_COUNT = 1

describe('access-log contract, shared by every implementation', () => {
  const implementations: Array<{ name: string; log: AccessLog; loggedLines: number }> = [
    { name: 'NoAccessLog', log: NoAccessLog, loggedLines: 0 },
    { name: 'LoggerAccessLog', log: new LoggerAccessLog(() => 0), loggedLines: REQUEST_LINE_COUNT }
  ]

  for (const implementation of implementations) {
    test(`${implementation.name}: start returns a number, and finish never throws`, () => {
      const { log, ctx } = harness(implementation.log)
      const startedAt = log.start()
      assert.equal(typeof startedAt, 'number')
      assert.doesNotThrow(() => log.finish(ctx, 200, startedAt))
    })

    test(`${implementation.name}: finish writes ${implementation.loggedLines} request line(s)`, () => {
      const { log, ctx, lines } = harness(implementation.log)
      log.finish(ctx, 200, log.start())
      assert.equal(lines.length, implementation.loggedLines)
    })
  }
})

describe('request duration', () => {
  test('is measured on the injected monotonic clock and rounded to two decimals', () => {
    const readings = [100, 112.3456]
    const { ctx, lines } = harness(NoAccessLog)
    const log = new LoggerAccessLog(() => readings.shift() ?? 0)
    log.finish(ctx, 200, log.start())
    const record: Record<string, unknown> = JSON.parse(lines[0] ?? '')
    assert.equal(record.ms, 12.35)
  })
})

describe('the production default of request logging', () => {
  test('is the named constant when dev is off and nothing is set', () => {
    assert.equal(resolveLogRequests({ env: undefined, option: undefined, dev: false }), REQUEST_LOGGING_DEFAULT_IN_PRODUCTION)
  })
})
