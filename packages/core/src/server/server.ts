import net from 'node:net'
import type { ParserLimits } from './parser.ts'
import { Connection } from './connection.ts'
import type { TimerConfig } from './connection-timers.ts'
import type { BodyLimitFor, RawHandler, Transport } from '../http/transport.ts'
import { ServerDefaults } from '../http/defaults.ts'
import { ServerEvent } from '../http/protocol.ts'
import { createHttpDate } from './http-date.ts'
import { systemRuntime } from '../support/runtime/runtime.ts'

const NOT_A_TCP_ADDRESS = 'The server is not listening on a TCP address'

export interface ServerOptions {
  handler: RawHandler
  limits?: Partial<ParserLimits>
  /** A route's own body limit for a request; it replaces `limits.maxBodyBytes` where it answers a number. */
  bodyLimitFor?: BodyLimitFor
  /** Time allowed to receive a full header section. Default 10s. */
  headersTimeoutMs?: number
  /** Time allowed to receive a full request (head + body). Default 30s. */
  requestTimeoutMs?: number
  /** Idle time allowed between requests on a keep-alive connection. Default 5s. */
  keepAliveTimeoutMs?: number
  /** Requests served per connection before it is closed. Default 0: no limit. */
  maxRequestsPerSocket?: number
  /** Max pipelined requests queued per connection before reading pauses. Default 16. */
  maxPipelined?: number
  /** Called with errors thrown by the handler (the client gets a 500). */
  onError?: (err: unknown) => void
  /** The wall clock in milliseconds, for the `Date` header. Default: the system clock. */
  now?: () => number
}

function timeoutsOf(options: ServerOptions): TimerConfig {
  return {
    headersMs: options.headersTimeoutMs ?? ServerDefaults.headersTimeoutMs,
    requestMs: options.requestTimeoutMs ?? ServerDefaults.requestTimeoutMs,
    idleMs: options.keepAliveTimeoutMs ?? ServerDefaults.keepAliveTimeoutMs,
    drainMs: options.requestTimeoutMs ?? ServerDefaults.requestTimeoutMs
  }
}

/** Own HTTP/1.1 server on `node:net`. Implements `Transport`. */
export class KovexHttpServer implements Transport {
  readonly options: ServerOptions
  readonly connections = new Set<Connection>()
  draining = false
  readonly #server: net.Server

  constructor(options: ServerOptions) {
    this.options = options
    const base = {
      handler: options.handler,
      maxRequests: options.maxRequestsPerSocket ?? ServerDefaults.maxRequestsPerSocket,
      maxPipelined: options.maxPipelined ?? ServerDefaults.maxPipelined,
      timeouts: timeoutsOf(options),
      isDraining: () => this.draining,
      httpDate: createHttpDate(options.now ?? systemRuntime.now),
      onClosed: (conn: Connection) => { this.connections.delete(conn) },
      ...(options.limits && { limits: options.limits }),
      ...(options.bodyLimitFor && { bodyLimitFor: options.bodyLimitFor }),
      ...(options.onError && { onError: options.onError })
    }
    this.#server = net.createServer({ noDelay: true }, (socket) => {
      this.connections.add(new Connection(socket, base))
    })
  }

  listen(port: number, host: string = ServerDefaults.host): Promise<net.AddressInfo> {
    return new Promise((resolve, reject) => {
      this.#server.once(ServerEvent.Error, reject)
      this.#server.listen(port, host, () => {
        this.#server.off(ServerEvent.Error, reject)
        const address = this.#server.address()
        if (address === null || typeof address === 'string') reject(new Error(NOT_A_TCP_ADDRESS))
        else resolve(address)
      })
    })
  }

  /** Stop accepting, finish in-flight requests, close idle connections. */
  close(graceMs: number = ServerDefaults.closeGraceMs): Promise<void> {
    this.draining = true
    return new Promise((resolve) => {
      this.#server.close(() => { clearTimeout(force); resolve() })
      for (const c of this.connections) c.drain()
      const force = setTimeout(() => { for (const c of this.connections) c.destroy() }, graceMs)
      force.unref()
    })
  }
}
