import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildLike } from '../../src/dev/ports.ts'

export interface FakeChildOptions {
  // A real child dies when it receives a signal; this mirrors that behaviour.
  exitOnKill?: boolean
  // A child that ignores every signal but this one, as a hung process ignores all but SIGKILL.
  exitOnlyOn?: NodeJS.Signals
}

export class FakeChild extends EventEmitter implements ChildLike {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly signals: NodeJS.Signals[] = []
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  readonly #exitOnKill: boolean
  readonly #exitOnlyOn: NodeJS.Signals | undefined

  constructor(options: FakeChildOptions = {}) {
    super()
    this.#exitOnKill = options.exitOnKill ?? false
    this.#exitOnlyOn = options.exitOnlyOn
  }

  kill(signal: NodeJS.Signals = 'SIGTERM'): boolean {
    this.signals.push(signal)
    if (this.#exitOnKill || signal === this.#exitOnlyOn) this.emitExit(null, signal)
    return true
  }

  emitExit(code: number | null, signal: NodeJS.Signals | null): void {
    this.exitCode = code
    this.signalCode = signal
    this.emit('exit', code, signal)
  }
}
