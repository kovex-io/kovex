import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createFixture, REPO_ROOT, routesSource, type Fixture } from './helpers/dev-fixture.ts'
import { typecheckProject, type TypecheckDeps } from '../src/commands/project-typecheck.ts'

const CLI = join(REPO_ROOT, 'packages', 'build', 'src', 'cli.ts')
const BUILD_COMMAND = 'build'
const OUT_DIR = 'dist'
const REPLY = 'ok'
const RELATIVE_ENTRY = 'src/app.ts'
const TYPE_ERROR_SOURCE = "export const broken: number = 'not a number'\n"

const fixtures: Fixture[] = []

afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.remove()
})

describe('kovex build, end to end', () => {
  test('a project with a type error fails to build and writes no output', async () => {
    const fixture = await createFixture()
    fixtures.push(fixture)
    await fixture.write('src/routes.ts', routesSource({ reply: REPLY }))
    await fixture.write('src/broken.ts', TYPE_ERROR_SOURCE)
    let failed = false
    try {
      execFileSync(process.execPath, [CLI, BUILD_COMMAND, fixture.entry, '--out', join(fixture.dir, OUT_DIR)], { cwd: fixture.dir, stdio: 'pipe' })
    } catch {
      failed = true
    }
    assert.equal(failed, true, 'the build must fail')
    assert.equal(existsSync(join(fixture.dir, OUT_DIR, 'server.mjs')), false, 'nothing is bundled')
  })

  test('kovex build with a relative entry typechecks from the project root', async () => {
    const fixture = await createFixture()
    fixtures.push(fixture)
    await fixture.write('src/routes.ts', routesSource({ reply: REPLY }))
    execFileSync(process.execPath, [CLI, BUILD_COMMAND, RELATIVE_ENTRY, '--out', OUT_DIR], { cwd: fixture.dir, stdio: 'pipe' })
    assert.equal(existsSync(join(fixture.dir, OUT_DIR, 'server.mjs')), true)
  })
})

const ROOT = '/work/app'
const ENTRY = `${ROOT}/src/app.ts`
const TSCONFIG = `${ROOT}/tsconfig.json`
const TSC = `${ROOT}/node_modules/.bin/tsc`
const TSC_OUTPUT = "src/a.ts(1,1): error TS2322: Type 'string' is not assignable to type 'number'."

interface FakeRun {
  deps: TypecheckDeps
  calls: { bin: string; args: readonly string[]; cwd: string }[]
}

function fakeDeps(present: readonly string[], result: ReturnType<TypecheckDeps['run']>): FakeRun {
  const calls: FakeRun['calls'] = []
  const deps: TypecheckDeps = {
    exists: (path) => present.includes(path),
    run: (bin, args, cwd) => { calls.push({ bin, args, cwd }); return result }
  }
  return { deps, calls }
}

const PROJECT = [`${ROOT}/package.json`, TSCONFIG, TSC]
const PASSED = { status: 0, stdout: '', stderr: '' }

function messageOf(run: () => void): string {
  try {
    run()
  } catch (error: unknown) {
    if (error instanceof Error) return error.message
  }
  return assert.fail('expected the typecheck to throw')
}

describe('typecheckProject', () => {
  test('a passing typecheck runs tsc on the root tsconfig, from the root', () => {
    const { deps, calls } = fakeDeps(PROJECT, PASSED)
    typecheckProject(ENTRY, deps)
    assert.deepEqual(calls, [{ bin: TSC, args: ['--noEmit', '-p', TSCONFIG], cwd: ROOT }])
  })

  test('a spawn error is reported as could-not-run, with the reason', () => {
    const { deps } = fakeDeps(PROJECT, { status: null, stdout: '', stderr: '', error: new Error('spawn EACCES') })
    const message = messageOf(() => typecheckProject(ENTRY, deps))
    assert.match(message, /Could not run .*tsc.*: spawn EACCES/)
    assert.equal(message.includes('undefined'), false)
  })

  test('a missing tsconfig is reported as missing, not as type errors', () => {
    const { deps, calls } = fakeDeps([`${ROOT}/package.json`, TSC], PASSED)
    assert.equal(messageOf(() => typecheckProject(ENTRY, deps)), `No tsconfig.json at ${TSCONFIG}. Create one or pass --no-typecheck.`)
    assert.equal(calls.length, 0)
  })

  test('a missing tsc names the project root', () => {
    const { deps, calls } = fakeDeps([`${ROOT}/package.json`, TSCONFIG], PASSED)
    assert.equal(messageOf(() => typecheckProject(ENTRY, deps)), `TypeScript (tsc) was not found in ${ROOT}/node_modules. Install typescript or pass --no-typecheck.`)
    assert.equal(calls.length, 0)
  })

  test('a failure names the tsconfig, the whole-project scope and --no-typecheck', () => {
    const { deps } = fakeDeps(PROJECT, { status: 2, stdout: TSC_OUTPUT, stderr: '' })
    const message = messageOf(() => typecheckProject(ENTRY, deps))
    for (const part of [TSCONFIG, 'whole project', '--no-typecheck', TSC_OUTPUT]) assert.ok(message.includes(part), `missing ${part} in ${message}`)
  })
})
