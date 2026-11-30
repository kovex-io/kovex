import { Bytes, seconds } from '../support/text/units.ts'

export const ParserDefaults = {
  maxHeaderBytes: 16 * Bytes.KiB,
  maxUriBytes: 8 * Bytes.KiB,
  maxHeaders: 100,
  maxBodyBytes: Bytes.MiB,
  maxChunkLineBytes: 128,
  maxMethodLength: 32,
  maxChunkSizeHexDigits: 13,
  maxContentLengthDigits: 15
} as const

/** The smallest storage a request body takes when its first bytes arrive, and the factor its size classes grow by. */
export const BodyBufferDefaults = {
  minimumBytes: 4 * Bytes.KiB,
  growthFactor: 2
} as const

/** A `maxRequestsPerSocket` of 0 keeps a connection open for any number of requests. Node's `http` uses the same value. */
export const UNLIMITED_REQUESTS = 0

export const ServerDefaults = {
  host: '127.0.0.1',
  headersTimeoutMs: seconds(10),
  requestTimeoutMs: seconds(30),
  keepAliveTimeoutMs: seconds(5),
  closeGraceMs: seconds(10),
  maxRequestsPerSocket: UNLIMITED_REQUESTS,
  maxPipelined: 16
} as const

const CONNECTION_CHECK_DIVISOR = 2
const MIN_CONNECTION_CHECK_MS = 100
/** A timeout of 0 disables that timer. Node's `http` uses the same value. */
export const TIMEOUT_DISABLED = 0

/**
 * How often `node:http` looks for connections past `headersTimeout` or `requestTimeout`. Its own default is 30 s,
 * so a shorter timeout would fire up to 30 s late. Undefined when both timeouts are disabled: nothing is checked for.
 */
export function connectionCheckIntervalMs(headersTimeoutMs: number, requestTimeoutMs: number): number | undefined {
  const enabled = [headersTimeoutMs, requestTimeoutMs].filter((timeoutMs) => timeoutMs !== TIMEOUT_DISABLED)
  if (enabled.length === 0) return undefined
  return Math.max(MIN_CONNECTION_CHECK_MS, Math.floor(Math.min(...enabled) / CONNECTION_CHECK_DIVISOR))
}

/** After refusing a body for its size the server keeps reading and drops what comes, so the client can read the refusal before the connection ends. */
export const RefusalDefaults = {
  discardWindowMs: seconds(2),
  discardLimitBytes: 4 * Bytes.MiB
} as const
