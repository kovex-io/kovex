import { HttpMethod, type Ctx } from '@kovex/core'
import { MemoryRateLimitStore, type RateLimitDecision, type RateLimitStore } from '@kovex/core/rate-limit'

const WRITE_METHODS: ReadonlySet<string> = new Set([HttpMethod.POST, HttpMethod.PUT, HttpMethod.PATCH, HttpMethod.DELETE])
// RateLimit counts every request it sees; a read gets this key, which is never counted.
const READ_KEY = ''
const UNKNOWN_CLIENT = 'unknown'
const UNCOUNTED = 0

/**
 * Limits only the requests that change data. RateLimit has no per-route switch, so reads share one key that this
 * store never counts, and writes are counted per client address.
 */
export class WriteRateLimitStore implements RateLimitStore {
  readonly #writes = new MemoryRateLimitStore()

  readonly key = (ctx: Ctx): string => (WRITE_METHODS.has(ctx.method) ? ctx.ip ?? UNKNOWN_CLIENT : READ_KEY)

  hit(key: string, windowMs: number, nowMs: number): RateLimitDecision | Promise<RateLimitDecision> {
    if (key === READ_KEY) return { count: UNCOUNTED, resetAtMs: nowMs + windowMs }
    return this.#writes.hit(key, windowMs, nowMs)
  }
}
