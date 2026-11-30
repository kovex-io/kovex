import type { SignalSource } from '../../src/dev/ports.ts'

type SignalListener = () => void

// Stands in for process-wide signal delivery, which a test cannot send safely.
export class FakeSignals implements SignalSource {
  readonly #listeners = new Map<NodeJS.Signals, Set<SignalListener>>()

  on(signal: NodeJS.Signals, listener: SignalListener): void {
    this.#setFor(signal).add(listener)
  }

  off(signal: NodeJS.Signals, listener: SignalListener): void {
    this.#setFor(signal).delete(listener)
  }

  emit(signal: NodeJS.Signals): void {
    for (const listener of [...this.#setFor(signal)]) listener()
  }

  listenerCount(): number {
    let total = 0
    for (const listeners of this.#listeners.values()) total += listeners.size
    return total
  }

  #setFor(signal: NodeJS.Signals): Set<SignalListener> {
    const existing = this.#listeners.get(signal)
    if (existing) return existing
    const created = new Set<SignalListener>()
    this.#listeners.set(signal, created)
    return created
  }
}
