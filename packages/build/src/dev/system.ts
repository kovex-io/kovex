import { watch } from 'node:fs'
import type { Clock, WatchFn } from './ports.ts'

// The only dev module that binds the real clock and file watcher; everything else takes them as ports.
export const systemClock: Clock = {
  now: () => Date.now(),
  after(ms, run) {
    const timer = setTimeout(run, ms)
    return () => clearTimeout(timer)
  }
}

export const nodeWatch: WatchFn = (root, listener, onError) => {
  const watcher = watch(root, { recursive: true }, (eventType, filename) => {
    listener({ eventType, filename })
  })
  watcher.on('error', onError)
  return { close: () => watcher.close() }
}
