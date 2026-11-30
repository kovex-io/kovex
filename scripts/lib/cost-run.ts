// Starts the benchmark servers under the cost probe (scripts/lib/cost-probe.mjs) and reads what it prints. Used by bench-cost.ts;
// bench-memory.ts reuses its build step and server list.
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { firstReading, parseIdleLine, parseProbeLine, type IdleMemory, type ProbeReading, type RequestCost } from './request-cost.ts'
import { requestsPerSecond, sleep, startServer, type Endpoint, type Server } from './server-load.ts'

export const SERVER_NAMES = ['raw', 'fastify', 'kovex', 'kovex-built'] as const
export type ServerName = (typeof SERVER_NAMES)[number]
/** What bench-memory measures: the `kovex build` output first, as production runs it, then the unbundled app and raw node:http. */
export const MEMORY_SERVERS = ['kovex-built', 'kovex', 'raw'] as const satisfies readonly ServerName[]
export type MemoryServer = (typeof MEMORY_SERVERS)[number]
export type Route = RequestCost['route']
export type ProbeMode = ProbeReading['kind']
export type Launches = Readonly<Record<ServerName, string>>

export const SERVERS_DIRECTORY = resolve('benchmarks/servers')
/** The end of a bench:cost result file's name in benchmarks/results, which also holds the throughput reports. */
export const COST_REPORT_SUFFIX = '-cost.json'
export const APP_FILE = join(SERVERS_DIRECTORY, 'kovex-app.mjs')

export const CostMessage = {
  noApp: `${APP_FILE} does not export an app with handler()`,
  noReading: (stderr: string): string => `the probe printed no reading (the warm-up may not have completed): ${stderr.trim()}`,
  noIdle: 'the server did not report idle memory in time',
  wrongKind: (expected: ProbeMode, got: ProbeMode): string => `a ${expected} run printed a ${got} reading`,
  usage: (flags: string, given: string): string => `usage: bench-cost ${flags}; got ${given}`
} as const

const BUILT_FILE = 'server.mjs'
const KOVEX_CLI = resolve('packages/build/src/cli.ts')
const PROBE_ARGS = ['--expose-gc', '--import', resolve('scripts/lib/cost-probe.mjs')] as const
const PROBE_MODE_ENV = 'COST_PROBE_MODE'
const LOG_FORMAT_ENV = { KOVEX_LOG_FORMAT: 'json' } as const
const STOP_SIGNAL = 'SIGINT'
const IDLE_SIGNAL = 'SIGUSR2'
const IDLE_SETTLE_MS = 1500
const REPLY_TIMEOUT_MS = 15000
const REPLY_POLL_MS = 20

export const routeOf = (endpoint: Endpoint): Route => (endpoint.name.startsWith('GET') ? 'GET' : 'POST')

export function buildKovexApp(directory: string): string {
  execFileSync(process.execPath, [KOVEX_CLI, 'build', APP_FILE, '--out', directory, '--no-typecheck'], { stdio: 'ignore' })
  return join(directory, BUILT_FILE)
}

export function launchesFor(builtFile: string): Launches {
  const own = (name: string): string => join(SERVERS_DIRECTORY, `${name}.mjs`)
  return { raw: own('raw'), fastify: own('fastify'), kovex: own('kovex'), 'kovex-built': builtFile }
}

interface Probed {
  readonly child: Server
  readonly port: number
  readonly stderr: () => string
}

async function startProbed(file: string, mode: ProbeMode): Promise<Probed> {
  const { child, port } = await startServer(file, PROBE_ARGS, { [PROBE_MODE_ENV]: mode, ...LOG_FORMAT_ENV })
  let output = ''
  child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString() })
  return { child, port, stderr: () => output }
}

async function untilExit(child: Server): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  await new Promise<void>((done) => child.once('exit', () => done()))
}

function isKind<M extends ProbeMode>(reading: ProbeReading, kind: M): reading is Extract<ProbeReading, { kind: M }> {
  return reading.kind === kind
}

async function stopAndRead<M extends ProbeMode>(probed: Probed, mode: M): Promise<Extract<ProbeReading, { kind: M }>> {
  probed.child.kill(STOP_SIGNAL)
  await untilExit(probed.child)
  const reading = firstReading(probed.stderr(), parseProbeLine)
  if (reading === undefined) throw new Error(CostMessage.noReading(probed.stderr()))
  if (!isKind(reading, mode)) throw new Error(CostMessage.wrongKind(mode, reading.kind))
  return reading
}

/** One server under load for `seconds`: its requests per second and what the probe read in `mode`. */
export async function probedRun<M extends ProbeMode>(file: string, mode: M, endpoint: Endpoint, seconds: number): Promise<{ rate: number; reading: Extract<ProbeReading, { kind: M }> }> {
  const probed = await startProbed(file, mode)
  try {
    const rate = await requestsPerSecond(probed.port, endpoint, seconds)
    return { rate, reading: await stopAndRead(probed, mode) }
  } finally {
    probed.child.kill()
  }
}

export async function idleRun(file: string): Promise<IdleMemory> {
  const probed = await startProbed(file, 'time')
  try {
    await sleep(IDLE_SETTLE_MS)
    probed.child.kill(IDLE_SIGNAL)
    const deadline = Date.now() + REPLY_TIMEOUT_MS
    for (;;) {
      const idle = firstReading(probed.stderr(), parseIdleLine)
      if (idle !== undefined) return idle
      if (Date.now() > deadline) throw new Error(CostMessage.noIdle)
      await sleep(REPLY_POLL_MS)
    }
  } finally {
    probed.child.kill()
  }
}
