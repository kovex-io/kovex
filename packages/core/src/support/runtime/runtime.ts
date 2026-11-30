import { existsSync } from 'node:fs'

/** What core reads from the outside world: the wall clock, the environment, standard output and whether a path exists. */
export interface Runtime {
  now(): number
  /** Milliseconds from a monotonic source, for measuring durations; `now` is for timestamps. */
  monotonic(): number
  exists(path: string): boolean
  readonly env: Readonly<Record<string, string | undefined>>
  readonly stdout: { write(text: string): void; readonly isTTY?: boolean }
}

// The ambient `process`, `Date.now`, `performance.now` and `node:fs` are named only here and in the static file-system port (plugins/static/file-system.ts); everything else is handed a Runtime.
export const systemRuntime: Runtime = {
  now: () => Date.now(),
  monotonic: () => performance.now(),
  exists: existsSync,
  env: process.env,
  stdout: process.stdout
}

export const systemResidentMemoryBytes = (): number => process.memoryUsage.rss()
