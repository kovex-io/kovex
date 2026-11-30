import { monitorEventLoopDelay } from 'node:perf_hooks'
import type { Plugin } from '../../app/plugin.ts'
import type { Ctx } from '../../context/ctx.ts'
import { Reply } from '../../context/reply.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { HttpMethod, isHttpMethod } from '../../support/http/http-method.ts'
import { Counter, Gauge, Histogram, labelSet, renderMetrics, type MetricFamily } from './metrics-registry.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { parseTraceparent } from '../../support/http/trace-context.ts'
import { Duration } from '../../support/text/units.ts'
import { systemResidentMemoryBytes } from '../../support/runtime/runtime.ts'
import { Phase } from '../../app/request/pipeline.ts'

export interface MetricsConfig {
  /** Default `/metrics`. */
  path?: string
  /** Upper bounds, in seconds, of the request duration histogram. Default 5 ms to 10 s. */
  buckets?: readonly number[]
  /** Also report resident memory and event loop lag. */
  includeProcess?: boolean
  /** Require a credential for the scrape, checked by the installed `Auth` strategies. Default `false`. */
  auth?: boolean
}

export interface ProcessSample {
  residentMemoryBytes: number
  eventLoopLagSeconds: number
}

export type ProcessSampler = () => ProcessSample

/** What the plugin needs from outside: a way to start measuring the process; the clock is the app's monotonic runtime clock. */
export interface MetricsDeps {
  startProcessSampler: () => ProcessSampler
}

const BUCKET_5_MS = 0.005
const BUCKET_10_MS = 0.01
const BUCKET_25_MS = 0.025
const BUCKET_50_MS = 0.05
const BUCKET_100_MS = 0.1
const BUCKET_250_MS = 0.25
const BUCKET_500_MS = 0.5
const BUCKET_1_S = 1
const BUCKET_2500_MS = 2.5
const BUCKET_5_S = 5
const BUCKET_10_S = 10
const NANOS_PER_SECOND = 1_000_000_000

export const MetricsDefaults = {
  Path: '/metrics',
  Buckets: [
    BUCKET_5_MS, BUCKET_10_MS, BUCKET_25_MS, BUCKET_50_MS, BUCKET_100_MS, BUCKET_250_MS,
    BUCKET_500_MS, BUCKET_1_S, BUCKET_2500_MS, BUCKET_5_S, BUCKET_10_S
  ]
} as const

export const MetricName = {
  Requests: 'http_requests_total',
  Duration: 'http_request_duration_seconds',
  InFlight: 'http_requests_in_flight',
  ResidentMemory: 'process_resident_memory_bytes',
  EventLoopLag: 'nodejs_eventloop_lag_seconds'
} as const

const MetricHelp = {
  Requests: 'Requests handled, by method, route pattern and status.',
  Duration: 'Request duration in seconds, by method, route pattern and status.',
  InFlight: 'Requests being handled right now.',
  ResidentMemory: 'Resident memory size in bytes.',
  EventLoopLag: 'Mean event loop delay in seconds since the last scrape.'
} as const

const LabelName = { Method: 'method', Route: 'route', Status: 'status' } as const

/** The route label for a request that matched no route. One value, so a scanner cannot grow the label set. */
export const UNMATCHED_ROUTE = 'unmatched'
const OTHER_METHOD = 'other'
const PLUGIN_NAME = 'metrics'
const NO_CONFIG: MetricsConfig = {}
const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

interface Instruments {
  requests: Counter
  duration: Histogram
  inFlight: Gauge
}

function createInstruments(buckets: readonly number[]): Instruments {
  return {
    requests: new Counter(MetricName.Requests, MetricHelp.Requests),
    duration: new Histogram(MetricName.Duration, MetricHelp.Duration, buckets),
    inFlight: new Gauge(MetricName.InFlight, MetricHelp.InFlight)
  }
}

function requestLabels(ctx: Ctx, status: number): string {
  return labelSet([
    [LabelName.Method, isHttpMethod(ctx.method) ? ctx.method : OTHER_METHOD],
    [LabelName.Route, ctx.route?.pattern ?? UNMATCHED_ROUTE],
    [LabelName.Status, String(status)]
  ])
}

function recordTrace(ctx: Ctx): void {
  const trace = parseTraceparent(ctx.headers[HttpHeader.Traceparent])
  if (trace !== undefined) ctx.setTrace(trace)
}

class RequestTracker {
  readonly instruments: Instruments
  readonly now: () => number
  constructor(instruments: Instruments, now: () => number) {
    this.instruments = instruments
    this.now = now
  }

  async track(ctx: Ctx, next: () => Promise<Reply>): Promise<Reply> {
    const startedAt = this.now()
    this.instruments.inFlight.add(1)
    let status: number = HttpStatus.InternalServerError
    try {
      const reply = await next()
      status = reply.status
      return reply
    } finally {
      this.instruments.inFlight.add(-1)
      this.#record(requestLabels(ctx, status), (this.now() - startedAt) / Duration.Second)
    }
  }

  #record(labels: string, seconds: number): void {
    this.instruments.requests.inc(labels)
    this.instruments.duration.observe(labels, seconds)
  }
}

interface ProcessGauges {
  memory: Gauge
  lag: Gauge
  sampler: ProcessSampler
}

function processFamilies(gauges: ProcessGauges | undefined): MetricFamily[] {
  if (gauges === undefined) return []
  const sample = gauges.sampler()
  gauges.memory.set(sample.residentMemoryBytes)
  gauges.lag.set(sample.eventLoopLagSeconds)
  return [gauges.memory, gauges.lag]
}

function startProcessGauges(deps: MetricsDeps, enabled: boolean): ProcessGauges | undefined {
  if (!enabled) return undefined
  return {
    memory: new Gauge(MetricName.ResidentMemory, MetricHelp.ResidentMemory),
    lag: new Gauge(MetricName.EventLoopLag, MetricHelp.EventLoopLag),
    sampler: deps.startProcessSampler()
  }
}

// By matched route, so a HEAD of the scrape path is recognised as well.
function isScrape(ctx: Ctx, path: string): boolean {
  return ctx.route?.method === HttpMethod.GET && ctx.route.pattern === path
}

/** Builds the plugin from its process sampler, so a test can supply one; the clock is the app's monotonic runtime clock. */
export const createMetrics = (deps: MetricsDeps): Plugin<MetricsConfig | void> => ({
  name: PLUGIN_NAME,
  install(app, config) {
    const settings = config ?? NO_CONFIG
    const path = settings.path ?? MetricsDefaults.Path
    const instruments = createInstruments(settings.buckets ?? MetricsDefaults.Buckets)
    const processGauges = startProcessGauges(deps, settings.includeProcess === true)
    const tracker = new RequestTracker(instruments, app.runtime.monotonic)
    const scrape = (): Reply => {
      const families = [instruments.requests, instruments.duration, instruments.inFlight, ...processFamilies(processGauges)]
      return new Reply(HttpStatus.OK, { [HttpHeader.ContentType]: PROMETHEUS_CONTENT_TYPE }, renderMetrics(families))
    }
    app.intercept(Phase.Setup, (ctx, next) => { recordTrace(ctx); return next() })
    // A route, not an answer from the monitoring phase: the security phase (RateLimit, Auth) runs before it.
    app.route(HttpMethod.GET, path, scrape, { hidden: true, auth: settings.auth === true })
    app.intercept(Phase.Monitoring, (ctx, next) => (isScrape(ctx, path) ? next() : tracker.track(ctx, next)))
  }
})

/** Mean event loop delay since the previous call, from Node's own histogram. */
function startEventLoopSampler(): ProcessSampler {
  const histogram = monitorEventLoopDelay()
  histogram.enable()
  return () => {
    const lagSeconds = Number.isFinite(histogram.mean) ? histogram.mean / NANOS_PER_SECOND : 0
    histogram.reset()
    return { residentMemoryBytes: systemResidentMemoryBytes(), eventLoopLagSeconds: lagSeconds }
  }
}

/**
 * Prometheus metrics at `path` (default /metrics), plus `traceparent` reading. The endpoint is a hidden route that
 * anyone who reaches the listener can read: pass `auth: true` to put it behind the installed `Auth` strategies, or
 * restrict the path with a network rule. With `includeProcess` the event-loop histogram stays enabled for the
 * lifetime of the process.
 */
export const Metrics: Plugin<MetricsConfig | void> = createMetrics({
  startProcessSampler: startEventLoopSampler
})
