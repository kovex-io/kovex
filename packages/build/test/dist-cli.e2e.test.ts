import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { freePort, REPO_ROOT, sleep, until } from './helpers/dev-fixture.ts'
import { killProcessGroup } from './helpers/process-group.ts'
import { DEV_HOST } from '../src/dev/constants.ts'

// The published binary, run the way a user's shell runs it: plain node, no TypeScript loader, no source condition.
// It needs `pnpm build` first, so it runs only when asked for; CI asks for it after its build step.
const GATE_VARIABLE = 'KOVEX_DIST_E2E'
const GATE_ON = '1'
const skip = process.env[GATE_VARIABLE] !== GATE_ON

const DIST_CLI = join(REPO_ROOT, 'packages/build/dist/cli.js')
const BUILD_MANIFEST = join(REPO_ROOT, 'packages/build/package.json')
const PROJECT_PREFIX = 'kovex-dist-e2e-'
const PROJECT_MANIFEST = { name: 'kovex-dist-fixture', type: 'module', private: true }
const KOVEX_SCOPE = '@kovex'
const ENTRY = 'app.ts'
const OUT_DIR = 'out'
const BUNDLE = 'server.mjs'
const HELLO_PATH = '/hello'
const HELLO_BODY = { message: 'hello' }
// kovex dev prints the address it bound, not a display name.
const READY_PREFIX = `http://${DEV_HOST}:`
const INTERRUPTED_EXIT = 130
const OK = 200
const HELLO_REPLY = `${OK} ${JSON.stringify(HELLO_BODY)}`
const POLL_MS = 50
const RUN_TIMEOUT_MS = 60_000
const REQUEST_TIMEOUT_MS = 2000

// Decorators need a real compile, so this entry proves the binary brings its own TypeScript loader.
const ENTRY_SOURCE = `import { Kovex, Controller, Get } from '@kovex/core'

@Controller('${HELLO_PATH}')
class HelloController {
  @Get('/')
  greet(): { message: string } {
    return ${JSON.stringify(HELLO_BODY)}
  }
}

const app = new Kovex()
app.controllers([HelloController])

export default app
`

function manifestVersion(): string {
  const manifest: { version: string } = JSON.parse(readFileSync(BUILD_MANIFEST, 'utf8'))
  return manifest.version
}

async function createProject(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), PROJECT_PREFIX))
  await mkdir(join(dir, 'node_modules', KOVEX_SCOPE), { recursive: true })
  await symlink(join(REPO_ROOT, 'packages', 'core'), join(dir, 'node_modules', KOVEX_SCOPE, 'core'), 'dir')
  await writeFile(join(dir, 'package.json'), JSON.stringify(PROJECT_MANIFEST))
  await writeFile(join(dir, ENTRY), ENTRY_SOURCE)
  return dir
}

// The status and the body as one line of text, or undefined while nothing listens yet.
async function hello(port: number): Promise<string | undefined> {
  try {
    const response = await fetch(`http://localhost:${port}${HELLO_PATH}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    return `${response.status} ${await response.text()}`
  } catch {
    return undefined
  }
}

async function firstReply(port: number): Promise<string | undefined> {
  const deadline = Date.now() + RUN_TIMEOUT_MS
  while (Date.now() < deadline) {
    const reply = await hello(port)
    if (reply !== undefined) return reply
    await sleep(POLL_MS)
  }
  return undefined
}

function exitOf(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => child.on('exit', (code) => resolve(code)))
}

describe('the published kovex binary, end to end', { skip }, () => {
  let project = ''
  const live = new Set<ChildProcess>()

  function start(command: string, args: readonly string[], env: NodeJS.ProcessEnv = process.env): { child: ChildProcess; output: () => string } {
    const child = spawn(command, [...args], { cwd: project, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    child.stdout?.on('data', (chunk: Buffer) => { output += chunk.toString() })
    child.stderr?.on('data', (chunk: Buffer) => { output += chunk.toString() })
    live.add(child)
    child.on('exit', () => live.delete(child))
    return { child, output: () => output }
  }

  before(async () => {
    project = await createProject()
  })

  after(async () => {
    for (const child of live) killProcessGroup(child, 'SIGKILL')
    await rm(project, { recursive: true, force: true })
  })

  test('dist/cli.js --version prints the version', () => {
    const run = spawnSync(process.execPath, [DIST_CLI, '--version'], { cwd: project, encoding: 'utf8', timeout: RUN_TIMEOUT_MS })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(run.stdout.trim(), manifestVersion())
  })

  test('dist/cli.js build bundles a TypeScript entry and the bundle answers a request', async () => {
    const built = spawnSync(process.execPath, [DIST_CLI, 'build', ENTRY, '--out', OUT_DIR, '--no-typecheck'], { cwd: project, encoding: 'utf8', timeout: RUN_TIMEOUT_MS })
    assert.equal(built.status, 0, built.stderr)
    const port = await freePort()
    const server = start(process.execPath, [join(OUT_DIR, BUNDLE)], { ...process.env, PORT: String(port) })
    try {
      assert.equal(await firstReply(port), HELLO_REPLY, server.output())
    } finally {
      killProcessGroup(server.child, 'SIGKILL')
    }
  })

  test('dist/cli.js dev starts and answers a request', async () => {
    const port = await freePort()
    const dev = start(process.execPath, [DIST_CLI, 'dev', ENTRY, '--port', String(port), '--no-typecheck'])
    const exited = exitOf(dev.child)
    const ready = await Promise.race([until(() => dev.output().includes(`${READY_PREFIX}${port}`), RUN_TIMEOUT_MS), exited.then(() => false)])
    assert.equal(ready, true, dev.output())
    assert.equal(await firstReply(port), HELLO_REPLY, dev.output())
    dev.child.kill('SIGINT')
    assert.equal(await exited, INTERRUPTED_EXIT, dev.output())
  })
})
