// HTTP throughput for Kovex and its comparison servers. Servers alternate across rounds, every run counts only
// 2xx replies, and a run with any other reply is refused. Run `pnpm build` first: Kovex loads from packages/core/dist.
import { execFileSync, spawn } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { cpus, loadavg } from 'node:os'
import { fileURLToPath } from 'node:url'
import autocannon from 'autocannon'
import { provenance } from '../scripts/lib/bench-provenance.ts'
import { allRouteLabels, parseListening, routesFor } from '../scripts/lib/bench-routes.ts'
import { median, nonSuccessCount, spread, successfulRate } from '../scripts/lib/bench-stats.ts'

const SERVERS_DIR = new URL('./servers/', import.meta.url)
const ALL_SERVERS = ['kovex', 'raw', 'fastify', 'express']
// Kovex with a declared response on both routes, one server per `responses` mode. Named with --servers; not part of the default comparison.
const RESPONSE_MODE_SERVERS = ['kovex-off', 'kovex-strip', 'kovex-enforce']
// Kovex on its own HTTP server. Named with --servers; this is the run that covers packages/core/src/server.
const OWN_TRANSPORT_SERVERS = ['kovex-own']
// Kovex with one plugin installed, answering one route each (see scripts/lib/bench-routes.ts). Named with --servers; not part of the default comparison.
const PLUGIN_SERVERS = ['kovex-session', 'kovex-static']
const KNOWN_SERVERS = [...ALL_SERVERS, ...RESPONSE_MODE_SERVERS, ...OWN_TRANSPORT_SERVERS, ...PLUGIN_SERVERS]
const DEFAULTS = { seconds: 10, connections: 32, rounds: 3, out: undefined, servers: ALL_SERVERS }
const START_TIMEOUT_MS = 10_000
const INVALID_RUN_EXIT_CODE = 2
const FIRST_ROUND = 0

function parseArgs(argv) {
  const options = { ...DEFAULTS }
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--seconds') options.seconds = Number(argv[++i])
    else if (argv[i] === '--connections') options.connections = Number(argv[++i])
    else if (argv[i] === '--rounds') options.rounds = Number(argv[++i])
    else if (argv[i] === '--out') options.out = argv[++i]
    else if (argv[i] === '--servers') options.servers = argv[++i].split(',')
    else throw new Error(`unknown option ${argv[i]}`)
  }
  const unknown = options.servers.filter((name) => !KNOWN_SERVERS.includes(name))
  if (unknown.length > 0) throw new Error(`unknown server ${unknown.join(', ')}; known: ${KNOWN_SERVERS.join(', ')}`)
  return options
}

function startServer(name) {
  const file = fileURLToPath(new URL(`${name}.mjs`, SERVERS_DIR))
  const child = spawn(process.execPath, [file], { env: { ...process.env, PORT: '0', NODE_ENV: 'production', KOVEX_LOG_FORMAT: 'json' }, stdio: ['ignore', 'pipe', 'inherit'] })
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { child.kill(); reject(new Error(`${name} did not print a listening line`)) }, START_TIMEOUT_MS)
    child.stdout.on('data', (chunk) => {
      for (const line of chunk.toString().split('\n')) {
        const listening = parseListening(line)
        if (listening !== undefined) {
          clearTimeout(timer)
          resolve({ child, url: `http://127.0.0.1:${listening.port}`, headers: listening.headers })
        }
      }
    })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
  })
}

async function measure(name, route, options) {
  const { child, url, headers } = await startServer(name)
  try {
    const result = await autocannon({ url: `${url}${route.url}`, connections: options.connections, duration: options.seconds, pipelining: 1, method: route.method, headers: { ...route.headers, ...headers }, body: route.body })
    return { rate: successfulRate(result), invalid: nonSuccessCount(result), load: loadavg()[0] }
  } finally {
    child.kill()
    await new Promise((resolve) => child.on('exit', resolve))
  }
}

// Rotates the start position each round, so no server always runs first or last.
function orderFor(servers, round) {
  const start = round % servers.length
  return [...servers.slice(start), ...servers.slice(FIRST_ROUND, start)]
}

async function runRounds(options) {
  const samples = {}
  for (let round = 0; round < options.rounds; round++) {
    for (const name of orderFor(options.servers, round)) {
      for (const route of routesFor(name)) {
        const key = `${name}|${route.label}`
        const result = await measure(name, route, options)
        if (result.invalid > 0) {
          console.error(`${key}: ${result.invalid} replies were not 2xx; this run is not a valid throughput`)
          process.exitCode = INVALID_RUN_EXIT_CODE
          return undefined
        }
        samples[key] = [...(samples[key] ?? []), result.rate]
        console.error(`round ${round + 1} ${key}: ${Math.round(result.rate)} req/s (load ${result.load.toFixed(1)})`)
      }
    }
  }
  return samples
}

function summarize(samples) {
  return Object.fromEntries(Object.entries(samples).map(([key, rates]) => [key, { median: median(rates), spread: spread(rates), rates }]))
}

function table(summary, options) {
  const labels = allRouteLabels(options.servers)
  const lines = [`| Server | ${labels.map((label) => `${label} req/s`).join(' | ')} |`, `|---|${labels.map(() => '---').join('|')}|`]
  for (const name of options.servers) {
    const cells = labels.map((label) => {
      const entry = summary[`${name}|${label}`]
      return entry ? `${Math.round(entry.median)} (spread ${(entry.spread * 100).toFixed(1)}%)` : '-'
    })
    lines.push(`| ${name} | ${cells.join(' | ')} |`)
  }
  return lines.join('\n')
}

const options = parseArgs(process.argv.slice(2))
const samples = await runRounds(options)
if (samples !== undefined) {
  const summary = summarize(samples)
  const { out: _out, ...recorded } = options
  const where = provenance({ git: (args) => execFileSync('git', args, { encoding: 'utf8' }), cpus: () => cpus().length, loadavg })
  const report = { date: new Date().toISOString(), node: process.version, platform: process.platform, ...where, options: recorded, summary, samples }
  console.log(table(summary, options))
  if (options.out !== undefined) writeFileSync(options.out, `${JSON.stringify(report, null, 2)}\n`)
}
