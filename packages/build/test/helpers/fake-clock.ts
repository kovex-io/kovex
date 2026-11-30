import type { Clock } from '../../src/dev/ports.ts'

interface PendingTimer {
  readonly dueAt: number
  readonly run: () => void
  cancelled: boolean
}

// Time moves only when a test calls advance(), so backoff and timeouts are exact.
export class FakeClock implements Clock {
  #now = 0
  readonly #timers: PendingTimer[] = []

  now(): number {
    return this.#now
  }

  after(ms: number, run: () => void): () => void {
    const timer: PendingTimer = { dueAt: this.#now + ms, run, cancelled: false }
    this.#timers.push(timer)
    return () => {
      timer.cancelled = true
    }
  }

  advance(ms: number): void {
    const target = this.#now + ms
    for (let next = this.#nextDue(target); next !== undefined; next = this.#nextDue(target)) {
      this.#now = next.dueAt
      this.#timers.splice(this.#timers.indexOf(next), 1)
      if (!next.cancelled) next.run()
    }
    this.#now = target
  }

  #nextDue(until: number): PendingTimer | undefined {
    const due = this.#timers.filter((timer) => timer.dueAt <= until)
    due.sort((a, b) => a.dueAt - b.dueAt)
    return due[0]
  }
}
