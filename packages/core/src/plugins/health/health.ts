import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { KovexBuilder } from '../../app/builder.ts'
import type { Plugin } from '../../app/plugin.ts'
import type { Ctx } from '../../context/ctx.ts'
import { Reply } from '../../context/reply.ts'
import { HttpError } from '../../support/errors/errors.ts'
import { ErrorCode } from '../../support/errors/error-code.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { HttpMethod } from '../../support/http/http-method.ts'
import { LogEvent } from '../../support/logging/log-event.ts'
import type { Logger } from '../../support/logging/logger.ts'
import { ContentType } from '../../support/http/media-type.ts'
import { HttpStatus, reasonPhrase } from '../../support/http/status.ts'
import { Phase } from '../../app/request/pipeline.ts'
import { canonicalPattern } from '../../routing/router.ts'

/** A dependency the readiness route asks; a check that throws or returns false makes the app not ready. */
export interface ReadinessCheck {
  name: string
  check(): boolean | Promise<boolean>
}

/** Reports the event loop's recent 99th-percentile delay, by which Health decides the app is overloaded. */
export interface LoadSensor {
  p99DelayMs(): number
}

export interface HealthConfig {
  /** Default `/health`. */
  liveness?: string
  /** Default `/ready`. */
  readiness?: string
  /** Above this delay the app sheds requests with 503 and reports not ready. Default 200. */
  maxEventLoopDelayMs?: number
  checks?: readonly ReadinessCheck[]
  /** Default: Node's event loop delay histogram. */
  sensor?: LoadSensor
}

const DEFAULT_MAX_EVENT_LOOP_DELAY_MS = 200

export const HealthDefaults = {
  Liveness: '/health',
  Readiness: '/ready',
  MaxEventLoopDelayMs: DEFAULT_MAX_EVENT_LOOP_DELAY_MS
} as const

const PLUGIN_NAME = 'health'
export const RETRY_AFTER_SECONDS = '1'
const NANOS_PER_MILLI = 1_000_000
const P99 = 99
const SENSOR_WINDOW_MS = 5000
const OK_BODY = JSON.stringify({ status: 'ok' })
export const UNAVAILABLE_BODY = JSON.stringify({ status: 'unavailable' })

/** Event loop delay (99th percentile) over a window that resets every 5 seconds, from Node's own histogram. */
export function createEventLoopSensor(now: () => number): LoadSensor {
  const histogram = monitorEventLoopDelay()
  histogram.enable()
  let windowStart = now()
  return {
    p99DelayMs() {
      const delay = histogram.percentile(P99) / NANOS_PER_MILLI
      if (now() - windowStart > SENSOR_WINDOW_MS) {
        histogram.reset()
        windowStart = now()
      }
      return delay
    }
  }
}

const jsonReply = (status: number, body: string, headers: Record<string, string> = {}): Reply =>
  new Reply(status, { [HttpHeader.ContentType]: ContentType.Json, ...headers }, body)

const unavailable = (): Reply =>
  jsonReply(HttpStatus.ServiceUnavailable, UNAVAILABLE_BODY, { [HttpHeader.RetryAfter]: RETRY_AFTER_SECONDS })

function sheddingReply(ctx: Ctx): Reply {
  const headers = { [HttpHeader.RetryAfter]: RETRY_AFTER_SECONDS }
  return ctx.fail(new HttpError(HttpStatus.ServiceUnavailable, reasonPhrase(HttpStatus.ServiceUnavailable), { code: ErrorCode.Overloaded, headers }))
}

async function checkPasses(entry: ReadinessCheck, log: Logger): Promise<boolean> {
  try {
    return await entry.check()
  } catch (err: unknown) {
    log.warn(LogEvent.HealthCheckFailed, { err, check: entry.name })
    return false
  }
}

async function allChecksPass(checks: readonly ReadinessCheck[], log: Logger): Promise<boolean> {
  const results = await Promise.all(checks.map((entry) => checkPasses(entry, log)))
  return results.every(Boolean)
}

/** Builds the plugin; `defaultSensor` is only called when the config gives no `sensor`. */
export const createHealth = (defaultSensor: (now: () => number) => LoadSensor): Plugin<HealthConfig | void> => ({
  name: PLUGIN_NAME,
  install(app, config) {
    const settings = config ?? {}
    const sensor = settings.sensor ?? defaultSensor(app.runtime.monotonic)
    const limit = settings.maxEventLoopDelayMs ?? HealthDefaults.MaxEventLoopDelayMs
    const liveness = canonicalPattern(settings.liveness ?? HealthDefaults.Liveness)
    const readiness = canonicalPattern(settings.readiness ?? HealthDefaults.Readiness)
    const overloaded = (): boolean => sensor.p99DelayMs() > limit
    registerRoutes(app, { liveness, readiness, checks: settings.checks ?? [], overloaded })
    const sheds = (pattern: string): boolean => pattern !== liveness && pattern !== readiness
    app.declareError({ status: HttpStatus.ServiceUnavailable, appliesTo: (route) => sheds(route.pattern) })
    app.intercept(Phase.Setup, (ctx: Ctx, next) =>
      sheds(ctx.path) && overloaded() ? Promise.resolve(sheddingReply(ctx)) : next())
  }
})

/**
 * A liveness and a readiness route, as hidden routes. Readiness fails during shutdown, under load and when a check
 * fails. Under load every other route is answered 503 with `Retry-After`.
 */
export const Health: Plugin<HealthConfig | void> = createHealth(createEventLoopSensor)

interface RouteSetup {
  liveness: string
  readiness: string
  checks: readonly ReadinessCheck[]
  overloaded: () => boolean
}

function registerRoutes(app: KovexBuilder, setup: RouteSetup): void {
  let shuttingDown = false
  app.onShutdown(() => { shuttingDown = true })
  app.route(HttpMethod.GET, setup.liveness, () => jsonReply(HttpStatus.OK, OK_BODY), { hidden: true })
  app.route(HttpMethod.GET, setup.readiness, async (ctx) => {
    const ready = !shuttingDown && !setup.overloaded() && await allChecksPass(setup.checks, ctx.log)
    return ready ? jsonReply(HttpStatus.OK, OK_BODY) : unavailable()
  }, { hidden: true })
}
