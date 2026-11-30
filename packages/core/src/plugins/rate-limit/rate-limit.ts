import { isIP } from 'node:net'
import type { Plugin } from '../../app/plugin.ts'
import type { Ctx } from '../../context/ctx.ts'
import { Reply } from '../../context/reply.ts'
import { HttpError } from '../../support/errors/errors.ts'
import { ErrorCode } from '../../support/errors/error-code.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { HttpMethod, isHttpMethod, withImplicitHead } from '../../support/http/http-method.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { Duration } from '../../support/text/units.ts'
import { Phase } from '../../app/request/pipeline.ts'
import { ipKey } from './ip-key.ts'

/** A key's hits in its current window, and when that window ends. */
export interface RateLimitDecision {
  count: number
  resetAtMs: number
}

/** Counts hits per key in fixed windows. A store shared between instances makes the limit hold across them. */
export interface RateLimitStore {
  /** Counts one hit for `key` and returns its window, starting a new one when the last has ended. */
  hit(key: string, windowMs: number, nowMs: number): RateLimitDecision | Promise<RateLimitDecision>
}

export interface RateLimitConfig {
  /** Requests allowed per key in one window. */
  max: number
  /** The window length in milliseconds. */
  windowMs: number
  /**
   * Defaults to the socket address. `x-forwarded-for` is only read when `trustProxy` is set.
   * Custom keys are not length-bounded, so the caller must keep them short.
   */
  key?: (ctx: Ctx) => string
  /** Default: a `MemoryRateLimitStore` of up to 10,000 keys, for one process. */
  store?: RateLimitStore
  /**
   * How many proxies you run in front of the application. The key is the `x-forwarded-for` entry that many places
   * from the right (`1`: the entry your own proxy appended) when it is an IP address, else the socket address.
   * Entries further left are written by the client and are never read.
   */
  trustProxy?: false | number
  /**
   * How many leading bits of an IPv6 address make the default key, 1 to 128. One client usually owns a whole /64 or
   * more, so keying whole addresses lets it mint keys at will. IPv4 addresses are keyed whole.
   */
  ipv6Prefix?: number
  /**
   * The methods that are limited; other requests pass without a hit or `RateLimit-*` headers. Listing GET also limits
   * HEAD, which the GET handler answers. Default: every request.
   */
  methods?: readonly HttpMethod[]
  /** Milliseconds since the epoch; injected so tests control time. */
  clock?: () => number
}

const PLUGIN_NAME = 'rate-limit'
const DEFAULT_MAX_KEYS = 10_000
const DEFAULT_IPV6_PREFIX = 56
const MAX_IPV6_PREFIX = 128
const MIN_IPV6_PREFIX = 1
const UNKNOWN_KEY = 'unknown'
const HOP_SEPARATOR = ','
const NOT_AN_IP = 0
const INVALID_MAX_KEYS_MESSAGE = 'MemoryRateLimitStore: maxKeys must be a positive integer'
// JSON has no NaN or Infinity and would print null; a string keeps its quotes so it is not read as a number.
const shown = (value: unknown): string => (typeof value === 'number' ? String(value) : JSON.stringify(value))
const RateLimitMessage = {
  MissingConfig: 'RateLimit: a config with max and windowMs is required',
  invalidMax: (value: unknown): string => `RateLimit: max must be a positive integer, got ${shown(value)}`,
  invalidWindow: (value: unknown): string => `RateLimit: windowMs must be a positive finite number, got ${shown(value)}`,
  invalidTrustProxy: (value: unknown): string =>
    `RateLimit: trustProxy must be false or a positive integer, got ${shown(value)}; pass the number of proxies in front of the application`,
  invalidIpv6Prefix: (value: unknown): string =>
    `RateLimit: ipv6Prefix must be an integer from ${MIN_IPV6_PREFIX} to ${MAX_IPV6_PREFIX}, got ${shown(value)}`,
  invalidMethods: (value: unknown): string =>
    `RateLimit: methods must be a non-empty list of ${Object.values(HttpMethod).join(', ')}, got ${shown(value)}`
} as const
const LIMIT_MESSAGE = 'Rate limit exceeded'

/**
 * Fixed-window counters in `Map`s, for one window length per store. A full store evicts the least recently used key, so
 * a new client is always counted; a key is dropped only after `maxKeys` other keys arrived since its last hit.
 *
 * Keys live in two generations: `#recent` takes every hit, `#older` is read once from the front, and a `Map` that is
 * both written and read from the front slows down on the holes that deletions leave.
 */
export class MemoryRateLimitStore implements RateLimitStore {
  #recent = new Map<string, RateLimitDecision>()
  #older = new Map<string, RateLimitDecision>()
  #olderKeys: Iterator<string> = this.#older.keys()
  readonly #maxKeys: number

  constructor(maxKeys: number = DEFAULT_MAX_KEYS) {
    if (!Number.isInteger(maxKeys) || maxKeys < 1) throw new RangeError(INVALID_MAX_KEYS_MESSAGE)
    this.#maxKeys = maxKeys
  }

  /** Number of tracked keys; diagnostic. */
  get size(): number {
    return this.#recent.size + this.#older.size
  }

  hit(key: string, windowMs: number, nowMs: number): RateLimitDecision {
    const current = this.#recent.get(key) ?? this.#older.get(key)
    const live = current !== undefined && nowMs < current.resetAtMs
    const entry = live ? { count: current.count + 1, resetAtMs: current.resetAtMs } : { count: 1, resetAtMs: nowMs + windowMs }
    this.#older.delete(key)
    this.#recent.delete(key)
    this.#recent.set(key, entry)
    this.#evictOldest()
    return { ...entry }
  }

  // Every key in `#recent` was used after every key in `#older`, and each map is in order of use, so the next key of
  // `#older` is the least recently used. When `#older` is spent, `#recent` becomes it.
  #evictOldest(): void {
    while (this.size > this.#maxKeys) {
      const next = this.#olderKeys.next()
      if (next.done === true) this.#rotate()
      else this.#older.delete(next.value)
    }
  }

  #rotate(): void {
    this.#older = this.#recent
    this.#recent = new Map()
    this.#olderKeys = this.#older.keys()
  }
}

type KeyFn = (ctx: Ctx) => string

// Each proxy appends the address it received from, so the entry `hops` places from the right is the one our outermost
// proxy saw. Anything left of it came from the client.
function forwardedClient(header: string | undefined, hops: number): string | undefined {
  if (header === undefined) return undefined
  const entries = header.split(HOP_SEPARATOR)
  const entry = entries[entries.length - hops]?.trim()
  return entry !== undefined && isIP(entry) !== NOT_AN_IP ? entry : undefined
}

function keyFunction(config: RateLimitConfig): KeyFn {
  if (config.key) return config.key
  const hops = config.trustProxy
  const prefix = config.ipv6Prefix ?? DEFAULT_IPV6_PREFIX
  if (hops !== undefined && hops !== false) {
    return (ctx) => ipKey(forwardedClient(ctx.headers[HttpHeader.XForwardedFor], hops) ?? ctx.ip ?? UNKNOWN_KEY, prefix)
  }
  return (ctx) => ipKey(ctx.ip ?? UNKNOWN_KEY, prefix)
}

function secondsUntil(resetAtMs: number, nowMs: number): number {
  return Math.max(0, Math.ceil((resetAtMs - nowMs) / Duration.Second))
}

function budgetHeaders(config: RateLimitConfig, decision: RateLimitDecision, resetSeconds: number): Record<string, string> {
  return {
    [HttpHeader.RateLimitLimit]: String(config.max),
    [HttpHeader.RateLimitRemaining]: String(Math.max(0, config.max - decision.count)),
    [HttpHeader.RateLimitReset]: String(resetSeconds)
  }
}

function limitedReply(ctx: Ctx, budget: Record<string, string>, retrySeconds: number): Reply {
  const headers = { ...budget, [HttpHeader.RetryAfter]: String(retrySeconds) }
  return ctx.fail(new HttpError(HttpStatus.TooManyRequests, LIMIT_MESSAGE, { code: ErrorCode.RateLimited, headers }))
}

function withHeaders(reply: Reply, headers: Record<string, string>): Reply {
  Object.assign(reply.headers, headers)
  return reply
}

// Checked first, so a value from a JavaScript caller or an environment string fails at install, not never-limit.
function assertValidConfig(config: RateLimitConfig | undefined): asserts config is RateLimitConfig {
  if (config === undefined) throw new TypeError(RateLimitMessage.MissingConfig)
  if (!Number.isSafeInteger(config.max) || config.max < 1) throw new RangeError(RateLimitMessage.invalidMax(config.max))
  if (!Number.isFinite(config.windowMs) || config.windowMs <= 0) throw new RangeError(RateLimitMessage.invalidWindow(config.windowMs))
  if (!isProxyCount(config.trustProxy)) throw new RangeError(RateLimitMessage.invalidTrustProxy(config.trustProxy))
  if (!isIpv6Prefix(config.ipv6Prefix)) throw new RangeError(RateLimitMessage.invalidIpv6Prefix(config.ipv6Prefix))
  if (!isMethodList(config.methods)) throw new RangeError(RateLimitMessage.invalidMethods(config.methods))
}

// An empty list would limit nothing, so it is refused rather than read as "off".
function isMethodList(value: unknown): boolean {
  return value === undefined || (Array.isArray(value) && value.length > 0 && value.every(isHttpMethod))
}

type MethodScope = (method: string) => boolean

const EVERY_METHOD: MethodScope = () => true

function methodScope(methods: readonly HttpMethod[] | undefined): MethodScope {
  if (methods === undefined) return EVERY_METHOD
  const limited = withImplicitHead(methods)
  return (method) => limited.has(method)
}

function isIpv6Prefix(value: unknown): boolean {
  return value === undefined || (Number.isInteger(value) && Number(value) >= MIN_IPV6_PREFIX && Number(value) <= MAX_IPV6_PREFIX)
}

function isProxyCount(value: unknown): boolean {
  return value === undefined || value === false || (Number.isSafeInteger(value) && Number(value) >= 1)
}

/**
 * Answers 429 once a key passes `max` requests in a window, and adds the `RateLimit-*` headers to every reply to a
 * limited method.
 */
export const RateLimit: Plugin<RateLimitConfig> = {
  name: PLUGIN_NAME,
  install(app, config) {
    assertValidConfig(config)
    const store = config.store ?? new MemoryRateLimitStore()
    const clock = config.clock ?? app.runtime.now
    const keyOf = keyFunction(config)
    const isLimited = methodScope(config.methods)
    app.declareError({ status: HttpStatus.TooManyRequests, appliesTo: (route) => isLimited(route.method) })
    app.intercept(Phase.Security, async (ctx, next) => {
      if (!isLimited(ctx.method)) return next()
      const nowMs = clock()
      const decision = await store.hit(keyOf(ctx), config.windowMs, nowMs)
      const resetSeconds = secondsUntil(decision.resetAtMs, nowMs)
      const headers = budgetHeaders(config, decision, resetSeconds)
      if (decision.count > config.max) return limitedReply(ctx, headers, resetSeconds)
      return withHeaders(await next(), headers)
    })
  }
}
