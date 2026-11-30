import type { Readable } from 'node:stream'
import type { SpawnOptions } from 'node:child_process'

export interface ChildLike {
  readonly stdout: Readable | null
  readonly stderr: Readable | null
  // Both stay null while the process runs; one of them is set once it has exited.
  readonly exitCode: number | null
  readonly signalCode: NodeJS.Signals | null
  kill(signal?: NodeJS.Signals): boolean
  on(event: 'exit', listener: (code: number | null, signal: NodeJS.Signals | null) => void): this
  on(event: 'error', listener: (error: Error) => void): this
}

export type SpawnFn = (command: string, args: readonly string[], options: SpawnOptions) => ChildLike

export interface Clock {
  now(): number
  after(ms: number, run: () => void): () => void
}

export interface SignalSource {
  on(signal: NodeJS.Signals, listener: () => void): void
  off(signal: NodeJS.Signals, listener: () => void): void
}

export interface WatchEvent {
  readonly eventType: string
  readonly filename: string | Buffer | null
}

export interface WatchHandle {
  close(): void
}

export type WatchFn = (root: string, listener: (event: WatchEvent) => void, onError: (error: Error) => void) => WatchHandle
