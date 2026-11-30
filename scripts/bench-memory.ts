// Usage: pnpm build && node scripts/bench-memory.ts
// For the Kovex app built with `kovex build`, the same app unbundled, and raw node:http: resident memory after start, after a
// fixed load, and the difference.
// Then the install size of both published packages. Never talks to the package registry.
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { buildKovexApp, launchesFor, MEMORY_SERVERS, type MemoryServer } from './lib/cost-run.ts'
import { growthBetween, type MemorySample } from './lib/memory-stats.ts'
import { installSize } from './lib/install-size.ts'
import { ENDPOINTS, requestsPerSecond, sleep, startServer, type Server } from './lib/server-load.ts'
import { packInto, PUBLISHED_PACKAGES, tarballDirectory, tarballFileSizes } from './release/tarballs.ts'

const LABELS: Readonly<Record<MemoryServer, string>> = {
  'kovex-built': 'kovex, built (kovex build)',
  kovex: 'kovex, unbundled (kovex dev, node app.ts)',
  raw: 'raw node:http'
}
const GC_PROBE = resolve('scripts/lib/gc-probe.mjs')
const PROBE_ARGS = ['--expose-gc', '--import', GC_PROBE] as const
const SNAPSHOT_SIGNAL = 'SIGUSR2'
const SNAPSHOT_POLL_MS = 20
const SNAPSHOT_TIMEOUT_MS = 15000
const LOAD_SECONDS = 10
const LOAD_ENDPOINT = ENDPOINTS[0]
const BYTES_PER_MIB = 1024 * 1024
const MIB_DIGITS = 1
const TEMP_PREFIX = 'kovex-memory-'
const MEMORY_FILE = 'memory.jsonl'
const MEMORY_FILE_ENV = 'MEM_OUT'

const mib = (bytes: number): string => `${(bytes / BYTES_PER_MIB).toFixed(MIB_DIGITS)} MiB`

function numberField(fields: ReadonlyMap<string, unknown>, key: string): number {
  const value = fields.get(key)
  if (typeof value !== 'number') throw new Error(`a memory line lacks a numeric ${key}`)
  return value
}

function toSample(line: string): MemorySample {
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`a memory line is not an object: ${line}`)
  const fields = new Map<string, unknown>(Object.entries(parsed))
  return {
    heapUsed: numberField(fields, 'heapUsed'),
    rss: numberField(fields, 'rss'),
    external: numberField(fields, 'external'),
    arrayBuffers: numberField(fields, 'arrayBuffers'),
    scavenges: numberField(fields, 'scavenges'),
    majorGcs: numberField(fields, 'majorGcs')
  }
}

function memoryLines(file: string): string[] {
  return readFileSync(file, 'utf8').split('\n').filter((line) => line.length > 0)
}

// The probe forces a GC and appends one line when it receives the signal, so memory is read after a collection.
async function sampleOf(child: Server, file: string): Promise<MemorySample> {
  const before = memoryLines(file).length
  child.kill(SNAPSHOT_SIGNAL)
  const deadline = Date.now() + SNAPSHOT_TIMEOUT_MS
  for (;;) {
    const lines = memoryLines(file)
    const latest = lines.at(-1)
    if (lines.length > before && latest !== undefined) return toSample(latest)
    if (Date.now() > deadline) throw new Error('the server did not report memory in time')
    await sleep(SNAPSHOT_POLL_MS)
  }
}

async function measureServer(name: MemoryServer, file: string, directory: string): Promise<string> {
  const memoryFile = join(directory, `${name}-${MEMORY_FILE}`)
  writeFileSync(memoryFile, '')
  const { child, port } = await startServer(file, PROBE_ARGS, { [MEMORY_FILE_ENV]: memoryFile })
  try {
    const started = await sampleOf(child, memoryFile)
    await requestsPerSecond(port, LOAD_ENDPOINT, LOAD_SECONDS)
    const loaded = await sampleOf(child, memoryFile)
    const growth = growthBetween(started, loaded)
    return `${LABELS[name]}: after start ${mib(started.rss)}, after ${LOAD_SECONDS} s of ${LOAD_ENDPOINT.name} ${mib(loaded.rss)}, difference ${mib(growth.rssBytes)}`
  } finally {
    child.kill()
  }
}

function installLines(): string[] {
  const tarballs = tarballDirectory(undefined)
  try {
    return PUBLISHED_PACKAGES.map((name) => {
      const size = installSize(tarballFileSizes(packInto(tarballs, name)))
      return `${name}: ${size.files} files, ${mib(size.bytes)}`
    })
  } finally {
    rmSync(tarballs, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), TEMP_PREFIX))
  try {
    const launches = launchesFor(buildKovexApp(directory))
    for (const name of MEMORY_SERVERS) console.log(await measureServer(name, launches[name], directory))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
  for (const line of installLines()) console.log(line)
}

await main()
