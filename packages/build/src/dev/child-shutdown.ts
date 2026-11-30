import { exitCodeFor, SHUTDOWN_SIGNALS } from './constants.ts'
import type { SignalSource } from './ports.ts'

export interface ShutdownDeps {
  readonly signals: SignalSource
  readonly stop: () => Promise<void>
  readonly exit: (code: number) => void
}

// Without this the dev child dies on a signal with its type checker still running.
export function installShutdown(deps: ShutdownDeps): void {
  let stopping = false
  const shutDown = (signal: NodeJS.Signals): void => {
    if (stopping) return
    stopping = true
    // A stop that fails must not keep the process alive: the exit is what the sender asked for.
    void deps.stop().catch(() => undefined).then(() => deps.exit(exitCodeFor(signal)))
  }
  for (const signal of SHUTDOWN_SIGNALS) deps.signals.on(signal, () => shutDown(signal))
}
