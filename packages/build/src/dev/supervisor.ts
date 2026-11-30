import type { SpawnOptions } from 'node:child_process'
import type { ChildLike, Clock, SignalSource, SpawnFn } from './ports.ts'
import {
  BACKOFF_FACTOR,
  BACKOFF_RESET_UPTIME_MS,
  ExitCode,
  exitCodeFor,
  FORWARD_KILL_TIMEOUT_MS,
  FORWARDED_SIGNALS,
  KILL_SIGNAL,
  MAX_BACKOFF_MS,
  MIN_BACKOFF_MS,
  STOP_SIGNAL,
  STOP_TIMEOUT_MS
} from './constants.ts'
import { forwardLines } from './line-buffer.ts'
import { terminate } from './terminate.ts'

const UNHANDLED_DECISION = 'unhandled exit decision'

export interface ChildExit {
  readonly code: number
  readonly signal: NodeJS.Signals | null
  readonly uptimeMs: number
  readonly forwardedSignal: NodeJS.Signals | null
}

const RESTART_AFTER = 'restart-after'

export type ExitDecision =
  | { readonly kind: 'restart-now' }
  | { readonly kind: typeof RESTART_AFTER; readonly ms: number }
  | { readonly kind: 'done'; readonly code: number }

export interface SupervisorOptions {
  readonly command: string
  readonly args: readonly string[]
  readonly spawnOptions?: SpawnOptions
  readonly spawn: SpawnFn
  readonly clock: Clock
  readonly signals: SignalSource
  readonly onOutput: (line: string) => void
}

export function nextBackoff(previousMs: number, uptimeMs: number): number {
  if (uptimeMs >= BACKOFF_RESET_UPTIME_MS) return MIN_BACKOFF_MS
  return Math.min(previousMs * BACKOFF_FACTOR, MAX_BACKOFF_MS)
}

export class Supervisor {
  readonly done: Promise<number>
  readonly #options: SupervisorOptions
  readonly #resolveDone: (code: number) => void
  readonly #forwarders = new Map<NodeJS.Signals, () => void>()
  #child: ChildLike | null = null
  #stopping = false
  #forwardedSignal: NodeJS.Signals | null = null
  #backoffMs = MIN_BACKOFF_MS
  #uptimeStart = 0
  #cancelRestart: (() => void) | null = null

  constructor(options: SupervisorOptions) {
    this.#options = options
    const outcome = Promise.withResolvers<number>()
    this.done = outcome.promise
    this.#resolveDone = outcome.resolve
  }

  start(): void {
    for (const signal of FORWARDED_SIGNALS) {
      const forwarder = () => this.#forward(signal)
      this.#forwarders.set(signal, forwarder)
      this.#options.signals.on(signal, forwarder)
    }
    this.#spawn()
  }

  async stop(): Promise<void> {
    this.#stopping = true
    this.#cancelPendingRestart()
    this.#removeSignalListeners()
    const child = this.#child
    if (child !== null) await terminate(child, { clock: this.#options.clock, signal: STOP_SIGNAL, timeoutMs: STOP_TIMEOUT_MS })
    this.#resolveDone(ExitCode.Ok)
  }

  #spawn(): void {
    this.#uptimeStart = this.#options.clock.now()
    const child = this.#options.spawn(this.#options.command, this.#options.args, {
      ...this.#options.spawnOptions,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.#child = child
    const flushOutput = [child.stdout, child.stderr].map((stream) => forwardLines(stream, this.#options.onOutput))
    child.on('exit', (code, signal) => {
      for (const flush of flushOutput) flush()
      this.#onExit(code, signal)
    })
    child.on('error', () => this.#finish(ExitCode.Failure))
  }

  #onExit(code: number | null, signal: NodeJS.Signals | null): void {
    this.#child = null
    if (this.#stopping) return

    const exit: ChildExit = {
      code: code ?? (signal ? exitCodeFor(signal) : ExitCode.Failure),
      signal,
      uptimeMs: this.#options.clock.now() - this.#uptimeStart,
      forwardedSignal: this.#forwardedSignal
    }
    this.#apply(this.#decide(exit))
  }

  #decide(exit: ChildExit): ExitDecision {
    if (exit.forwardedSignal !== null) {
      return { kind: 'done', code: exitCodeFor(exit.signal ?? exit.forwardedSignal) }
    }
    if (exit.code === ExitCode.Restart) return { kind: 'restart-now' }
    if (exit.code === ExitCode.Ok) return { kind: 'done', code: ExitCode.Ok }
    // A usage error will fail the same way again (for example a port that is taken), so it is not retried.
    if (exit.code === ExitCode.Usage) return { kind: 'done', code: ExitCode.Usage }
    return { kind: RESTART_AFTER, ms: nextBackoff(this.#backoffMs, exit.uptimeMs) }
  }

  #apply(decision: ExitDecision): void {
    switch (decision.kind) {
      case 'restart-now':
        this.#backoffMs = MIN_BACKOFF_MS
        this.#spawn()
        return
      case RESTART_AFTER:
        this.#backoffMs = decision.ms
        this.#cancelRestart = this.#options.clock.after(decision.ms, () => this.#restartFromBackoff())
        return
      case 'done':
        this.#finish(decision.code)
        return
      default:
        throw new Error(UNHANDLED_DECISION)
    }
  }

  #restartFromBackoff(): void {
    this.#cancelRestart = null
    this.#spawn()
  }

  // With no live child (a restart is pending), the interrupt ends supervision instead of being dropped.
  // A second interrupt means the first was not obeyed, so the child is killed; so is a child that has not stopped in time.
  #forward(signal: NodeJS.Signals): void {
    const child = this.#child
    if (this.#forwardedSignal !== null) {
      child?.kill(KILL_SIGNAL)
      return
    }
    this.#forwardedSignal = signal
    if (child === null) {
      this.#finish(exitCodeFor(signal))
      return
    }
    void terminate(child, { clock: this.#options.clock, signal, timeoutMs: FORWARD_KILL_TIMEOUT_MS })
  }

  #finish(code: number): void {
    this.#cancelPendingRestart()
    this.#removeSignalListeners()
    this.#resolveDone(code)
  }

  #cancelPendingRestart(): void {
    this.#cancelRestart?.()
    this.#cancelRestart = null
  }

  #removeSignalListeners(): void {
    for (const [signal, forwarder] of this.#forwarders) {
      this.#options.signals.off(signal, forwarder)
    }
    this.#forwarders.clear()
  }
}
