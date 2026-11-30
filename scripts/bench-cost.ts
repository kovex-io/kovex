// Usage: pnpm build && pnpm bench:cost [--rounds <n>] [--seconds <n>]
// What one request costs each server: CPU per request, promises, Errors and reply header bytes, idle memory, and the time Kovex's
// own handler takes with no socket. Servers alternate across rounds. Writes benchmarks/results/<date>-cost.json.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { cpus, loadavg, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { RawHandler, RawRequest, Responder } from '../packages/core/src/index.ts'
import { isRecord } from '../test-support/values.ts'
import { provenance } from './lib/bench-provenance.ts'
import { median, spread } from './lib/bench-stats.ts'
import { APP_FILE, buildKovexApp, COST_REPORT_SUFFIX, CostMessage, idleRun, launchesFor, probedRun, routeOf, SERVER_NAMES, type Launches, type Route, type ServerName } from './lib/cost-run.ts'
import type { IdleMemory, ProbeReading, RequestCost } from './lib/request-cost.ts'
import { ENDPOINTS, type Endpoint } from './lib/server-load.ts'

const COUNT_SECONDS_SHARE = 2
const TEMP_PREFIX = 'kovex-cost-'
const RESULTS_DIRECTORY = resolve('benchmarks/results')
const FLAGS = { rounds: '--rounds', seconds: '--seconds' } as const
const FLAG_NAMES = ['rounds', 'seconds'] as const
const DEFAULTS: Options = { rounds: 3, seconds: 8 }
const LAYER_WARMUP_REQUESTS = 30000
const LAYER_REQUESTS = 300000
const NANOS_PER_MICRO = 1000
const BYTES_PER_MIB = 1024 * 1024
const DIGITS = 1
const PERCENT = 100
const DATE_LENGTH = 'YYYY-MM-DD'.length

type Options = { readonly [Name in (typeof FLAG_NAMES)[number]]: number }
type CountReading = Extract<ProbeReading, { kind: 'count' }>

interface Cell {
  readonly server: ServerName
  readonly route: Route
  readonly endpoint: Endpoint
  readonly rates: number[]
  readonly cpu: number[]
}

interface Measured extends Cell {
  readonly count: CountReading
}

function parseOptions(argv: readonly string[]): Options {
  const values = { ...DEFAULTS }
  for (let index = 0; index < argv.length; index += 2) {
    const name = FLAG_NAMES.find((candidate) => FLAGS[candidate] === argv[index])
    const value = Number(argv[index + 1])
    if (name === undefined || !Number.isFinite(value) || value <= 0) {
      throw new Error(CostMessage.usage(FLAG_NAMES.map((candidate) => `[${FLAGS[candidate]} <n>]`).join(' '), argv.slice(index, index + 2).join(' ')))
    }
    values[name] = value
  }
  return values
}

function orderFor<T>(items: readonly T[], round: number): T[] {
  const start = round % items.length
  return [...items.slice(start), ...items.slice(0, start)]
}

const newCells = (): Cell[] => SERVER_NAMES.flatMap((server) => ENDPOINTS.map((endpoint) => ({ server, route: routeOf(endpoint), endpoint, rates: [], cpu: [] })))

async function measureTime(cells: readonly Cell[], launches: Launches, options: Options): Promise<void> {
  for (let round = 0; round < options.rounds; round++) {
    for (const server of orderFor(SERVER_NAMES, round)) {
      for (const cell of cells.filter((candidate) => candidate.server === server)) {
        const { rate, reading } = await probedRun(launches[server], 'time', cell.endpoint, options.seconds)
        cell.rates.push(rate)
        cell.cpu.push(reading.cpuMicrosPerRequest)
        console.error(`round ${round + 1} ${server} ${cell.route}: ${Math.round(rate)} req/s, ${reading.cpuMicrosPerRequest.toFixed(DIGITS)} us/request (load ${loadavg()[0]?.toFixed(DIGITS)})`)
      }
    }
  }
}

async function measureCounts(cells: readonly Cell[], launches: Launches, options: Options): Promise<Measured[]> {
  const measured: Measured[] = []
  for (const cell of cells) {
    const { reading } = await probedRun(launches[cell.server], 'count', cell.endpoint, Math.ceil(options.seconds / COUNT_SECONDS_SHARE))
    measured.push({ ...cell, count: reading })
  }
  return measured
}

const toRow = (cell: Measured): RequestCost => ({
  server: cell.server,
  route: cell.route,
  requestsPerSecond: median(cell.rates),
  cpuMicrosPerRequest: median(cell.cpu),
  promisesPerRequest: cell.count.promisesPerRequest,
  errorsPerRequest: cell.count.errorsPerRequest,
  headerBytesPerReply: cell.count.headerBytesPerReply
})

function isApp(value: unknown): value is { handler(): RawHandler } {
  return typeof value === 'object' && value !== null && 'handler' in value && typeof value.handler === 'function'
}

const rawGet: RawRequest = {
  method: 'GET',
  target: '/users/42',
  version: 1,
  headers: { host: 'localhost' },
  keepAlive: true,
  expectContinue: false,
  hasBody: false,
  body: Buffer.alloc(0),
  remoteAddress: '127.0.0.1'
}

const stubResponder: Responder = { sent: false, send: (status) => status }

async function handlerMicrosPerRequest(): Promise<number> {
  const loaded: unknown = await import(pathToFileURL(APP_FILE).href)
  if (!isRecord(loaded) || !isApp(loaded.default)) throw new Error(CostMessage.noApp)
  const handle = loaded.default.handler()
  for (let index = 0; index < LAYER_WARMUP_REQUESTS; index++) await handle(rawGet, stubResponder)
  const started = process.hrtime.bigint()
  for (let index = 0; index < LAYER_REQUESTS; index++) await handle(rawGet, stubResponder)
  return Number(process.hrtime.bigint() - started) / NANOS_PER_MICRO / LAYER_REQUESTS
}

const mib = (bytes: number): string => (bytes / BYTES_PER_MIB).toFixed(DIGITS)

function table(cells: readonly Measured[]): string {
  const lines = ['| Server | Route | req/s (spread) | CPU us/request (spread) | Promises/request | Errors/request | Header bytes/reply |', '|---|---|---|---|---|---|---|']
  for (const cell of cells) {
    const row = toRow(cell)
    lines.push(`| ${row.server} | ${row.route} | ${Math.round(row.requestsPerSecond)} (${(spread(cell.rates) * PERCENT).toFixed(DIGITS)}%) | ${row.cpuMicrosPerRequest.toFixed(DIGITS)} (${(spread(cell.cpu) * PERCENT).toFixed(DIGITS)}%) | ${row.promisesPerRequest.toFixed(DIGITS)} | ${row.errorsPerRequest.toFixed(DIGITS + 1)} | ${Math.round(row.headerBytesPerReply)} |`)
  }
  return lines.join('\n')
}

function idleTable(idle: ReadonlyMap<ServerName, IdleMemory>): string {
  const lines = ['| Server | Idle resident MiB | Idle heap MiB |', '|---|---|---|']
  for (const [name, memory] of idle) lines.push(`| ${name} | ${mib(memory.rssBytes)} | ${mib(memory.heapUsedBytes)} |`)
  return lines.join('\n')
}

async function measureIdle(launches: Launches): Promise<Map<ServerName, IdleMemory>> {
  const idle = new Map<ServerName, IdleMemory>()
  for (const name of SERVER_NAMES) idle.set(name, await idleRun(launches[name]))
  return idle
}

function writeReport(options: Options, rows: readonly RequestCost[], idle: ReadonlyMap<ServerName, IdleMemory>, handlerMicros: number): string {
  const where = provenance({ git: (args) => execFileSync('git', [...args], { encoding: 'utf8' }), cpus: () => cpus().length, loadavg })
  const date = new Date().toISOString()
  const file = join(RESULTS_DIRECTORY, `${date.slice(0, DATE_LENGTH)}${COST_REPORT_SUFFIX}`)
  const report = { date, node: process.version, platform: process.platform, ...where, options, rows, idle: Object.fromEntries(idle), handlerMicrosPerRequest: handlerMicros }
  writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`)
  return file
}

async function main(): Promise<void> {
  const options = parseOptions(process.argv.slice(2))
  const directory = mkdtempSync(join(tmpdir(), TEMP_PREFIX))
  try {
    const launches = launchesFor(buildKovexApp(directory))
    const cells = newCells()
    await measureTime(cells, launches, options)
    const measured = await measureCounts(cells, launches, options)
    const idle = await measureIdle(launches)
    const handlerMicros = await handlerMicrosPerRequest()
    console.log(table(measured))
    console.log(idleTable(idle))
    console.log(`kovex handler with a stub responder, GET /users/42: ${handlerMicros.toFixed(DIGITS + 1)} us/request`)
    console.log(`wrote ${writeReport(options, measured.map(toRow), idle, handlerMicros)}`)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

await main()
