import { resolve } from 'node:path'
import { isIgnoredPath } from './ignored-path.ts'
import type { Clock, WatchEvent, WatchFn } from './ports.ts'

export type WatchListener = (paths: readonly string[]) => void

export interface Watcher {
  on(listener: WatchListener): void
  close(): void
}

export interface WatcherOptions {
  root: string
  debounceMs: number
  watch: WatchFn
  clock: Clock
  onError: (error: Error) => void
}

const NO_FILENAME = ''
const CURRENT_DIR = '.'

// Some platforms report the root directory itself; that is not a change to a file.
function nameOf(event: WatchEvent): string | undefined {
  const name = event.filename?.toString()
  if (name === undefined || name === NO_FILENAME || name === CURRENT_DIR) return undefined
  return name
}

export function createWatcher(options: WatcherOptions): Watcher {
  const { debounceMs, watch, clock, onError } = options
  const root = resolve(options.root)
  const listeners: WatchListener[] = []
  const pending = new Set<string>()
  let cancelFlush: (() => void) | undefined

  function flush(): void {
    cancelFlush = undefined
    const batch = [...pending]
    pending.clear()
    for (const listener of listeners) listener(batch)
  }

  function schedule(): void {
    cancelFlush?.()
    cancelFlush = clock.after(debounceMs, flush)
  }

  function record(event: WatchEvent): void {
    const name = nameOf(event)
    if (name === undefined) return
    const absolutePath = resolve(root, name)
    if (isIgnoredPath(absolutePath, root)) return
    pending.add(absolutePath)
    schedule()
  }

  const handle = watch(root, record, onError)

  return {
    on(listener) {
      listeners.push(listener)
    },
    close() {
      cancelFlush?.()
      cancelFlush = undefined
      pending.clear()
      handle.close()
    }
  }
}
