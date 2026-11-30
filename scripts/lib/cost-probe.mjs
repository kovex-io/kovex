// Test-only preload (node --expose-gc --import cost-probe.mjs), never imported by src. It counts the requests node:http serves.
// COST_PROBE_MODE=time: CPU per request after a warm-up. COST_PROBE_MODE=count: promises, Errors and reply header bytes (counting slows
// the server, so it is a run of its own). SIGINT prints one `COST {json}` line of totals on stderr. SIGUSR2 forces two collections
// and prints one `IDLE {json}` line with the resident and heap bytes.
import { createHook } from 'node:async_hooks'
import diagnostics from 'node:diagnostics_channel'

const WARMUP_REQUESTS = 20000
const WARMUP_POLL_MS = 50
const mode = process.env.COST_PROBE_MODE ?? 'time'

const state = { requests: 0, warm: false, cpuAtWarmup: undefined, promises: 0, errors: 0, headerBytes: 0 }

diagnostics.subscribe('http.server.request.start', () => { state.requests++ })
const warmupWatch = setInterval(() => {
  if (state.warm || state.requests < WARMUP_REQUESTS) return
  state.warm = true
  state.requests = 0
  state.cpuAtWarmup = process.cpuUsage()
}, WARMUP_POLL_MS)
warmupWatch.unref()

if (mode === 'count') {
  createHook({ init(_id, type) { if (state.warm && type === 'PROMISE') state.promises++ } }).enable()
  const NativeError = globalThis.Error
  globalThis.Error = new Proxy(NativeError, { construct(target, args, newTarget) { if (state.warm) state.errors++; return Reflect.construct(target, args, newTarget) } })
  diagnostics.subscribe('http.server.response.finish', ({ response }) => { if (state.warm) state.headerBytes += response._header?.length ?? 0 })
}

process.on('SIGUSR2', () => {
  globalThis.gc()
  globalThis.gc()
  const { rss, heapUsed } = process.memoryUsage()
  process.stderr.write(`IDLE ${JSON.stringify({ rss, heapUsed })}\n`)
})

process.on('SIGINT', () => {
  if (!state.warm) process.exit(1)
  const cpu = process.cpuUsage(state.cpuAtWarmup)
  const totals = mode === 'time' ? { requests: state.requests, cpuMicros: cpu.user + cpu.system } : { requests: state.requests, promises: state.promises, errors: state.errors, headerBytes: state.headerBytes }
  process.stderr.write(`COST ${JSON.stringify(totals)}\n`)
  process.exit(0)
})
