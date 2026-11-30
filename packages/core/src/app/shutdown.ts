import type { Logger } from '../support/logging/logger.ts'
import { LogEvent } from '../support/logging/log-event.ts'
import { Signal } from '../support/runtime/signal.ts'

/** The slice of `process` this class uses, so tests can substitute a fake. */
interface ProcessLike {
  on(signal: NodeJS.Signals, listener: (signal: NodeJS.Signals) => void): void
  off(signal: NodeJS.Signals, listener: (signal: NodeJS.Signals) => void): void
  exit(code?: number): void
}

export interface GracefulShutdownDeps {
  close: () => Promise<void>
  log: Logger
  signals?: NodeJS.Signals[]
  /** Injectable for tests; defaults to the real `process`. */
  process?: ProcessLike
}

/**
 * Turns termination signals into a graceful close: the first signal drains and exits 0 (1 if
 * closing fails), a second signal gives up waiting and exits 1.
 */
export class GracefulShutdown {
  readonly #close: () => Promise<void>
  readonly #log: Logger
  readonly #signals: NodeJS.Signals[]
  readonly #process: ProcessLike
  #handler: ((signal: NodeJS.Signals) => void) | undefined

  constructor(deps: GracefulShutdownDeps) {
    this.#close = deps.close
    this.#log = deps.log
    this.#signals = deps.signals ?? [Signal.Terminate, Signal.Interrupt]
    this.#process = deps.process ?? process
  }

  start(): void {
    if (this.#handler) return
    let received = 0
    this.#handler = (signal) => {
      // Exiting is this class's job: a signal handler that only closes would leave the process to whatever else holds it open.
      if (++received > 1) { this.#process.exit(1); return }
      this.#log.info(LogEvent.ShuttingDown, { signal })
      this.#close().then(() => this.#process.exit(0), () => this.#process.exit(1))
    }
    for (const s of this.#signals) this.#process.on(s, this.#handler)
  }

  stop(): void {
    if (!this.#handler) return
    for (const s of this.#signals) this.#process.off(s, this.#handler)
    this.#handler = undefined
  }
}
