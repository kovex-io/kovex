import { TIMEOUT_DISABLED } from '../http/defaults.ts'

export interface TimerConfig {
  /** Time allowed to receive a full header section. */
  headersMs: number
  /** Time allowed to receive a full request (head + body). */
  requestMs: number
  /** Idle time allowed between requests on a keep-alive connection. */
  idleMs: number
  /** Time a client may leave written data unread before being dropped. */
  drainMs: number
}

export interface TimerCallbacks {
  headers(): void
  request(): void
  idle(): void
  drain(): void
}

function arm(callback: () => void, durationMs: number): NodeJS.Timeout | undefined {
  return durationMs === TIMEOUT_DISABLED ? undefined : setTimeout(callback, durationMs)
}

export const ReadPhase = { Idle: 'idle', Head: 'head', Body: 'body' } as const
export type ReadPhase = (typeof ReadPhase)[keyof typeof ReadPhase]

/**
 * The four independent timeouts of one connection, so `Connection` only reacts to events. Reading a request has one
 * phase at a time: idle (between requests), head (the headers timer runs) and body (only the request timer runs). The
 * phase decides which timers may start, so a late event cannot re-arm a timer that the phase has already retired.
 */
export class ConnectionTimers {
  readonly #cfg: TimerConfig
  readonly #on: TimerCallbacks
  #headers: NodeJS.Timeout | undefined
  #request: NodeJS.Timeout | undefined
  #idle: NodeJS.Timeout | undefined
  #drain: NodeJS.Timeout | undefined
  #phase: ReadPhase = ReadPhase.Idle

  constructor(cfg: TimerConfig, on: TimerCallbacks) {
    this.#cfg = cfg
    this.#on = on
  }

  get phase(): ReadPhase { return this.#phase }

  /** Idle → head: arms the headers and request timers. In any other phase nothing changes. */
  messageStarted(): void {
    if (this.#phase !== ReadPhase.Idle) return
    this.#phase = ReadPhase.Head
    this.#headers = arm(this.#on.headers, this.#cfg.headersMs)
    this.#request = arm(this.#on.request, this.#cfg.requestMs)
  }

  /** → body: the headers are complete, so only the request timer still bounds the message. */
  headParsed(): void {
    if (this.#phase === ReadPhase.Body) return
    clearTimeout(this.#headers)
    if (this.#phase === ReadPhase.Idle) this.#request = arm(this.#on.request, this.#cfg.requestMs)
    this.#phase = ReadPhase.Body
  }

  /** → idle: the message is complete or was refused, so its timers stop. */
  messageEnded(): void {
    this.#phase = ReadPhase.Idle
    clearTimeout(this.#headers)
    clearTimeout(this.#request)
  }

  /** (Re)start the keep-alive idle timer. It runs only between messages: never while a head or body is read. */
  startIdle(): void {
    if (this.#phase !== ReadPhase.Idle) return
    clearTimeout(this.#idle)
    this.#idle = arm(this.#on.idle, this.#cfg.idleMs)
  }

  clearIdle(): void { clearTimeout(this.#idle) }

  /** Start the unread-data timer unless it is already running. */
  startDrain(): void { this.#drain ??= arm(this.#on.drain, this.#cfg.drainMs) }

  clearDrain(): void {
    clearTimeout(this.#drain)
    this.#drain = undefined
  }

  clearAll(): void {
    this.messageEnded()
    this.clearIdle()
    this.clearDrain()
  }
}
