// Test-only preload (node --expose-gc --import gc-probe.mjs): SIGUSR2 forces a GC and appends one JSON line
// with memoryUsage() and the GC counts seen so far to the file named by MEM_OUT. Never imported by src.
import { appendFileSync } from 'node:fs'
import { PerformanceObserver, constants } from 'node:perf_hooks'

const counts = { scavenges: 0, majorGcs: 0 }
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) {
    const kind = entry.detail?.kind ?? entry.kind
    if (kind === constants.NODE_PERFORMANCE_GC_MINOR) counts.scavenges++
    else if (kind === constants.NODE_PERFORMANCE_GC_MAJOR) counts.majorGcs++
  }
}).observe({ entryTypes: ['gc'] })

process.on('SIGUSR2', () => {
  const before = { ...counts }
  globalThis.gc()
  // The forced GC is counted after this snapshot, so the line reflects the load, not the probe.
  appendFileSync(process.env.MEM_OUT, `${JSON.stringify({ ...process.memoryUsage(), ...before })}\n`)
})
