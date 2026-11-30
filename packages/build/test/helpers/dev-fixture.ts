import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEV_HOST, MAX_HOT_RELOADS_ENV } from '../../src/dev/constants.ts'
import { OutputLog, type OutputMark } from './output-log.ts'
import { killProcessGroup } from './process-group.ts'

export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const CLI = join(REPO_ROOT, 'packages/build/src/cli.ts')
const FIXTURE_PREFIX = 'kovex-dev-e2e-'
const PROJECT_DIR = 'project'
const SRC_DIR = 'src'
const KOVEX_SCOPE = '@kovex'
const TYPESCRIPT_PACKAGE = 'typescript'
const FILLER_DIR = 'filler'
const FILLER_PADDING_CHARS = 2000
const FILLER_INDEX = 'index.ts'
const APP_FILE = 'app.ts'
const DEV_COMMAND = 'dev'
// The start-up banner prints the local URL once the server is listening.
const READY_PREFIX = `http://${DEV_HOST}:`
// The message the dev command prints when its port is taken (dev-command.ts).
const PORT_IN_USE_TEXT = 'is in use'
const START_ATTEMPTS = 3
const POLL_MS = 25
const REQUEST_TIMEOUT_MS = 2000
const SLOW_MS = 800
const WAIT_MS = 15000
const NO_TYPECHECK_FLAG = '--no-typecheck'

const PACKAGE_JSON = { name: 'kovex-dev-fixture', type: 'module', private: true }
const TSCONFIG = {
  compilerOptions: { strict: true, noEmit: true, allowImportingTsExtensions: true, types: ['node'], target: 'ES2023', lib: ['ES2024', 'ESNext.Decorators'], module: 'NodeNext', moduleResolution: 'NodeNext', skipLibCheck: true },
  include: [SRC_DIR]
}

// Filler modules give a reload a realistic module graph: every project module is re-evaluated under a new generation.
export function fillerModuleSource(index: number): string {
  return `export const value: number = ${index}\nexport const padding = '${'x'.repeat(FILLER_PADDING_CHARS)}'\n`
}

export function fillerIndexSource(count: number): string {
  const indices = Array.from({ length: count }, (_, index) => index)
  const imports = indices.map((index) => `import { value as v${index} } from './m${index}.ts'`).join('\n')
  const total = indices.map((index) => `v${index}`).join(' + ')
  return `${imports}\nexport const fillerTotal: number = ${total.length > 0 ? total : '0'}\n`
}

export interface RoutesSource {
  reply: string
  prelude?: string
  extra?: string
  duplicate?: boolean
}

// The route module is hot-swapped; the entry only wires it up, since an edit to the entry restarts the server.
export function routesSource(options: RoutesSource): string {
  const duplicateRoute = options.duplicate === true ? `\n  @Get('/')\n  again() {\n    return { reply: 'twin' }\n  }\n` : ''
  return `import { Controller, Get } from '@kovex/core'
import './${FILLER_DIR}/${FILLER_INDEX}'
${options.prelude ?? ''}
@Controller('/hello')
export class HelloController {
  @Get('/')
  greet() {
    return { reply: '${options.reply}', pid: process.pid }
  }
${duplicateRoute}
  @Get('/slow')
  async slow() {
    await new Promise((resolve) => setTimeout(resolve, ${SLOW_MS}))
    return { reply: '${options.reply}', pid: process.pid }
  }

  @Get('/memory')
  memory() {
    globalThis.gc?.()
    return { reply: '${options.reply}', pid: process.pid, heapUsedBytes: process.memoryUsage().heapUsed }
  }
}
${options.extra ?? ''}
`
}

const ENTRY_SOURCE = `import { Kovex } from '@kovex/core'
import { HelloController } from './routes.ts'

const app = new Kovex()
app.controllers([HelloController])

export default app
`

export interface Fixture {
  readonly dir: string
  readonly fillerDir: string
  readonly entry: string
  write(relativePath: string, text: string): Promise<void>
  remove(): Promise<void>
}

// node_modules links only what the app needs: the tsc binaries and the workspace core package.
export interface FixtureOptions {
  fillerModules?: number
}

export async function createFixture(options: FixtureOptions = {}): Promise<Fixture> {
  // TypeScript 7's tsc --watch does not watch a directory as near the root as /tmp/<name>/src, which is where a
  // project made directly in Linux's temporary directory puts it, so the project sits one level deeper.
  const scratch = await mkdtemp(join(tmpdir(), FIXTURE_PREFIX))
  const dir = join(scratch, PROJECT_DIR)
  const nodeModules = join(dir, 'node_modules')
  await mkdir(join(nodeModules, KOVEX_SCOPE), { recursive: true })
  await symlink(join(REPO_ROOT, 'node_modules', '.bin'), join(nodeModules, '.bin'), 'dir')
  // .bin/tsc is a relative link into the typescript package, so that package must sit beside it.
  await symlink(join(REPO_ROOT, 'node_modules', TYPESCRIPT_PACKAGE), join(nodeModules, TYPESCRIPT_PACKAGE), 'dir')
  // Node type declarations are needed because the imported core source uses Buffer and process.
  await symlink(join(REPO_ROOT, 'node_modules', '@types'), join(nodeModules, '@types'), 'dir')
  await symlink(join(REPO_ROOT, 'packages', 'core'), join(nodeModules, KOVEX_SCOPE, 'core'), 'dir')
  await writeFile(join(dir, 'package.json'), JSON.stringify(PACKAGE_JSON, null, 2))
  await writeFile(join(dir, 'tsconfig.json'), JSON.stringify(TSCONFIG, null, 2))
  await mkdir(join(dir, SRC_DIR))
  await writeFile(join(dir, SRC_DIR, APP_FILE), ENTRY_SOURCE)
  const fillerDir = join(dir, SRC_DIR, FILLER_DIR)
  await mkdir(fillerDir)
  const fillerCount = options.fillerModules ?? 0
  for (let index = 0; index < fillerCount; index++) {
    await writeFile(join(fillerDir, `m${index}.ts`), fillerModuleSource(index))
  }
  await writeFile(join(fillerDir, FILLER_INDEX), fillerIndexSource(fillerCount))
  return {
    dir,
    fillerDir,
    entry: join(dir, SRC_DIR, APP_FILE),
    write: (relativePath, text) => writeFile(join(dir, relativePath), text),
    remove: () => rm(scratch, { recursive: true, force: true })
  }
}

export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.on('error', reject)
    server.listen(0, () => {
      const address = server.address()
      server.close(() => {
        if (typeof address === 'object' && address !== null) resolve(address.port)
        else reject(new Error('the free port probe did not get a port'))
      })
    })
  })
}

export interface Reply {
  readonly status: number
  readonly reply: string
  readonly pid: number
}

export interface DevServerOptions {
  typecheck?: boolean
  maxHotReloads?: number
  exposeGc?: boolean
}

export const LIVE_CHILDREN = new Set<ChildProcessWithoutNullStreams>()

// Kills every dev server still running, including the child that a killed parent left behind.
export function killLiveChildren(): void {
  for (const child of LIVE_CHILDREN) killProcessGroup(child, 'SIGKILL')
  LIVE_CHILDREN.clear()
}

export function devArgs(entry: string, port: number, options: DevServerOptions): string[] {
  const typecheckArgs = options.typecheck === false ? [NO_TYPECHECK_FLAG] : []
  return [CLI, DEV_COMMAND, entry, '--port', String(port), ...typecheckArgs]
}

export function spawnDev(entry: string, port: number, options: DevServerOptions = {}): ChildProcessWithoutNullStreams {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (options.maxHotReloads !== undefined) env[MAX_HOT_RELOADS_ENV] = String(options.maxHotReloads)
  if (options.exposeGc === true) env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --expose-gc`.trim()
  const child = spawn(process.execPath, devArgs(entry, port, options), { cwd: REPO_ROOT, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
  LIVE_CHILDREN.add(child)
  child.on('exit', () => LIVE_CHILDREN.delete(child))
  return child
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// Polls until the condition holds or the deadline passes; the caller decides what a timeout means.
export async function until(condition: () => boolean, timeoutMs: number = WAIT_MS): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (!condition()) {
    if (Date.now() > deadline) return false
    await sleep(POLL_MS)
  }
  return true
}

export class DevServer {
  readonly port: number
  readonly #child: ChildProcessWithoutNullStreams
  readonly #exited: Promise<number | null>
  readonly #log = new OutputLog()

  private constructor(port: number, child: ChildProcessWithoutNullStreams) {
    this.port = port
    this.#child = child
    child.stdout.on('data', (chunk: Buffer) => { this.#log.append(chunk.toString()) })
    child.stderr.on('data', (chunk: Buffer) => { this.#log.append(chunk.toString()) })
    this.#exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)))
  }

  // freePort() releases its probe before the dev server binds, so another process can take the port in between.
  // A port already in use is retried on a new port; any other start-up failure is reported at once.
  static async start(entry: string, options: DevServerOptions = {}): Promise<DevServer> {
    for (let attempt = 1; ; attempt++) {
      const port = await freePort()
      const server = new DevServer(port, spawnDev(entry, port, options))
      await until(() => server.#startSettled(port))
      if (server.output.includes(`${READY_PREFIX}${port}`)) return server
      if (!server.#portWasTaken() || attempt === START_ATTEMPTS) {
        throw new Error(`dev server did not become ready; output: ${server.output}`)
      }
    }
  }

  #startSettled(port: number): boolean {
    return this.output.includes(`${READY_PREFIX}${port}`) || this.#portWasTaken()
  }

  #portWasTaken(): boolean {
    return this.output.includes(PORT_IN_USE_TEXT)
  }

  get output(): string {
    return this.#log.text
  }

  mark(): OutputMark {
    return this.#log.mark()
  }

  async get(path: string): Promise<Reply | undefined> {
    try {
      const response = await fetch(`http://${DEV_HOST}:${this.port}${path}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
      const body: unknown = await response.json()
      return toReply(response.status, body)
    } catch {
      return undefined
    }
  }

  // Polls the route until it answers with the expected reply; connection errors while restarting are expected.
  async waitForReply(path: string, reply: string, timeoutMs: number = WAIT_MS): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    while (Date.now() <= deadline) {
      const current = await this.get(path)
      if (current?.status === 200 && current.reply === reply) return true
      await sleep(POLL_MS)
    }
    return false
  }

  // Matches anywhere in the output so far, including text from before any reload.
  async waitForOutput(pattern: RegExp, timeoutMs: number = WAIT_MS): Promise<boolean> {
    return until(() => pattern.test(this.#log.text), timeoutMs)
  }

  // Matches only output produced after the mark, so an earlier crash cannot satisfy a later wait.
  async waitForOutputAfter(mark: OutputMark, pattern: RegExp, timeoutMs: number = WAIT_MS): Promise<boolean> {
    return until(() => pattern.test(this.#log.since(mark)), timeoutMs)
  }

  get pid(): number {
    if (this.#child.pid === undefined) throw new Error('the dev server has no pid')
    return this.#child.pid
  }

  // Signals the supervisor process alone, as a process manager does; the rest of its group gets nothing.
  async signalSupervisor(signal: NodeJS.Signals): Promise<number | null> {
    this.#child.kill(signal)
    return this.#exited
  }

  async stop(): Promise<number | null> {
    this.#child.kill('SIGINT')
    return this.#exited
  }

  // A terminal's Ctrl+C signals the whole foreground group, grandchildren included, not just the CLI process.
  async interruptAsTerminal(): Promise<number | null> {
    killProcessGroup(this.#child, 'SIGINT')
    return this.#exited
  }
}

function toReply(status: number, body: unknown): Reply | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  if (!('reply' in body) || typeof body.reply !== 'string') return undefined
  if (!('pid' in body) || typeof body.pid !== 'number') return undefined
  return { status, reply: body.reply, pid: body.pid }
}
