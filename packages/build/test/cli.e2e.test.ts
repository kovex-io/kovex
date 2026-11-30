import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { killProcessGroup } from './helpers/process-group.ts'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const CLI = join(REPO_ROOT, 'packages/build/src/cli.ts')
const TRACE = join(REPO_ROOT, 'packages/build/test/helpers/trace-resolved.mjs')
const EXAMPLE = join(REPO_ROOT, 'examples/aot/app.ts')
const USAGE_EXIT = 2
const RESOLVED_PREFIX = 'RESOLVED '
const LISTENS_NO_DEFAULT = join(REPO_ROOT, 'packages/build/test/fixtures/listens-no-default.ts')
const FAILURE_EXIT = 1
const BUILD_EXIT_BUDGET_MS = 10_000
const HEAVY_MODULES = ['/packages/core/', '/node_modules/esbuild/']

interface Run {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

function runCli(args: readonly string[], extraImports: readonly string[] = []): Promise<Run> {
  const importArgs = extraImports.flatMap((path) => ['--import', path])
  return new Promise((resolveRun) => {
    const child = spawn(process.execPath, ['--import', 'tsx', ...importArgs, CLI, ...args], { cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk: Buffer) => { stdout += chunk.toString() })
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    child.on('exit', (code) => resolveRun({ code, stdout, stderr }))
  })
}

function resolvedUrls(stderr: string): string[] {
  return stderr.split('\n').filter((line) => line.startsWith(RESOLVED_PREFIX)).map((line) => line.slice(RESOLVED_PREFIX.length))
}

describe('kovex CLI, end to end', () => {
  test('kovex dev without an entry prints its usage and loads neither core nor esbuild', async () => {
    const run = await runCli(['dev'], [TRACE])
    assert.equal(run.code, USAGE_EXIT)
    assert.match(run.stderr, /Usage: kovex dev/)
    const heavy = resolvedUrls(run.stderr).filter((url) => HEAVY_MODULES.some((part) => url.includes(part)))
    assert.deepEqual(heavy, [])
  })

  test('kovex build with no entry exits 2 and prints its usage', async () => {
    const run = await runCli(['build'])
    assert.equal(run.code, USAGE_EXIT)
    assert.match(run.stderr, /Usage: kovex build/)
  })

  test('kovex build of the example app exits 0 and prints the built line', async () => {
    const out = await mkdtemp(join(tmpdir(), 'kovex-cli-build-'))
    try {
      const run = await runCli(['build', resolve(EXAMPLE), '--out', out])
      assert.equal(run.code, 0, run.stderr)
      assert.match(run.stdout, /^built .*server\.mjs/m)
      assert.match(run.stdout, /3 routes, 3 schemas/)
    } finally {
      await rm(out, { recursive: true, force: true })
    }
  })

  test('kovex build exits 1 within 10 s when the entry listens and exports nothing', async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', CLI, 'build', LISTENS_NO_DEFAULT, '--no-typecheck'], { cwd: REPO_ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
    const exited = new Promise<number | null>((resolveExit) => child.on('exit', (code) => resolveExit(code)))
    const budget = new Promise<'timeout'>((resolveBudget) => setTimeout(() => resolveBudget('timeout'), BUILD_EXIT_BUDGET_MS).unref())
    try {
      const outcome = await Promise.race([exited, budget])
      assert.equal(outcome, FAILURE_EXIT, `expected exit 1, got ${String(outcome)}; stderr: ${stderr}`)
      assert.match(stderr, /has no default export/)
    } finally {
      if (child.exitCode === null) killProcessGroup(child, 'SIGKILL')
    }
  })
})
