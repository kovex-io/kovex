import { spawn, type ChildProcessByStdio } from 'node:child_process'
import type { Readable } from 'node:stream'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { MemorySample } from '../../../../scripts/lib/memory-stats.ts'

const GC_PROBE = fileURLToPath(new URL('../../../../scripts/lib/gc-probe.mjs', import.meta.url))
const LISTENING_PORT = /"port":(\d+)/
const SNAPSHOT_SIGNAL = 'SIGUSR2'
const POLL_MS = 20
const READY_TIMEOUT_MS = 15000
const SNAPSHOT_TIMEOUT_MS = 15000

type ServerProcess = ChildProcessByStdio<null, Readable, Readable>

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function toSample(line: string): MemorySample {
  const parsed: unknown = JSON.parse(line)
  if (typeof parsed !== 'object' || parsed === null) throw new Error(`memory line is not an object: ${line}`)
  const fields = new Map<string, unknown>(Object.entries(parsed))
  const read = (key: string): number => {
    const value = fields.get(key)
    if (typeof value !== 'number') throw new Error(`memory line lacks a numeric ${key}: ${line}`)
    return value
  }
  return { heapUsed: read('heapUsed'), rss: read('rss'), external: read('external'), arrayBuffers: read('arrayBuffers'), scavenges: read('scavenges'), majorGcs: read('majorGcs') }
}

// A built server started with --expose-gc and the gc probe, so a test can force a GC and read memory on demand.
export class ProbedServer {
  readonly port: number
  readonly #child: ServerProcess
  readonly #memoryFile: string
  readonly #dir: string
  readonly #probed: boolean

  private constructor(port: number, child: ServerProcess, memoryFile: string, dir: string, probed: boolean) {
    this.port = port
    this.#child = child
    this.#memoryFile = memoryFile
    this.#dir = dir
    this.#probed = probed
  }

  get pid(): number {
    const pid = this.#child.pid
    if (pid === undefined) throw new Error('the server process has no pid')
    return pid
  }

  // With probe false the server runs plain (no --expose-gc, no probe module), which is what idle RSS must be measured on.
  static async start(serverFile: string, options: { probe?: boolean } = {}): Promise<ProbedServer> {
    const probe = options.probe ?? true
    const dir = await mkdtemp(join(tmpdir(), 'kovex-memory-'))
    const memoryFile = join(dir, 'memory.jsonl')
    await writeFile(memoryFile, '')
    const nodeArgs = probe ? ['--expose-gc', '--import', GC_PROBE, serverFile] : [serverFile]
    const child = spawn(process.execPath, nodeArgs, {
      env: { ...process.env, PORT: '0', NODE_ENV: 'production', MEM_OUT: memoryFile, KOVEX_LOG_FORMAT: 'json' },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    const port = await ProbedServer.#waitForPort(child)
    child.stdout.resume()
    child.stderr.resume()
    return new ProbedServer(port, child, memoryFile, dir, probe)
  }

  static #waitForPort(child: ServerProcess): Promise<number> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the server did not print its port in time')), READY_TIMEOUT_MS)
      child.stdout.on('data', (chunk: Buffer) => {
        const match = LISTENING_PORT.exec(chunk.toString())
        if (match?.[1] === undefined) return
        clearTimeout(timer)
        resolve(Number(match[1]))
      })
      child.on('exit', () => reject(new Error('the server exited before listening')))
    })
  }

  async #lines(): Promise<string[]> {
    return (await readFile(this.#memoryFile, 'utf8')).split('\n').filter((line) => line.length > 0)
  }

  async snapshot(): Promise<MemorySample> {
    if (!this.#probed) throw new Error('snapshot() needs a server started with the probe')
    const before = (await this.#lines()).length
    this.#child.kill(SNAPSHOT_SIGNAL)
    const deadline = Date.now() + SNAPSHOT_TIMEOUT_MS
    for (;;) {
      const lines = await this.#lines()
      const latest = lines.at(-1)
      if (lines.length > before && latest !== undefined) return toSample(latest)
      if (Date.now() > deadline) throw new Error('the server did not report memory in time')
      await sleep(POLL_MS)
    }
  }

  async stop(): Promise<void> {
    this.#child.kill('SIGKILL')
    await rm(this.#dir, { recursive: true, force: true })
  }
}
