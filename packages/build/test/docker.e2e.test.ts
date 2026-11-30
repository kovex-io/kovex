import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { REPO_ROOT, sleep } from './helpers/dev-fixture.ts'
import { record } from '../../../test-support/values.ts'

const run = promisify(execFile)

const GATE_VARIABLE = 'KOVEX_DOCKER_E2E'
const GATE_ON = '1'
const EXAMPLE_DIR = join(REPO_ROOT, 'examples', 'docker')
const CONTEXT_PREFIX = 'kovex-docker-e2e-'
const VENDOR_DIR = 'vendor'
const PACKAGE_JSON = 'package.json'
const LOCKFILE_ARGS = ['install', '--lockfile-only']
const CORE = { name: '@kovex/core', dir: 'core' }
const BUILD = { name: '@kovex/build', dir: 'build' }
const CONTAINER_PORT = 3000
const IMAGE_TAG = `kovex-docker-e2e:${process.pid}`
const CONTAINER_NAME = `kovex-docker-e2e-${process.pid}`
const BUILD_TIMEOUT_MS = 900_000
const READY_TIMEOUT_MS = 60_000
const POLL_MS = 250
const STOP_SECONDS = 10
const OK = 200
const EXIT_CODE_FORMAT = '{{.State.ExitCode}}'

const docker = (args: readonly string[], cwd?: string) =>
  run('docker', [...args], { cwd, maxBuffer: 64 * 1024 * 1024, timeout: BUILD_TIMEOUT_MS }).then((r) => r.stdout.trim())

// `pnpm pack` writes `<name>-<version>.tgz`; the example reads the tarball through `file:` specs.
async function packInto(dir: string, destination: string): Promise<string> {
  const packed = await run('pnpm', ['pack', '--pack-destination', destination], { cwd: join(REPO_ROOT, 'packages', dir) })
  return packed.stdout.trim().split('\n').pop() ?? ''
}

async function prepareContext(): Promise<string> {
  const context = await mkdtemp(join(tmpdir(), CONTEXT_PREFIX))
  await cp(EXAMPLE_DIR, context, { recursive: true })
  const vendor = join(context, VENDOR_DIR)
  await run('mkdir', ['-p', vendor])
  const corePath = await packInto(CORE.dir, vendor)
  const buildPath = await packInto(BUILD.dir, vendor)
  const manifest = record(JSON.parse(await readFile(join(context, PACKAGE_JSON), 'utf8')))
  const coreSpec = `file:${VENDOR_DIR}/${corePath.split('/').pop()}`
  record(manifest.dependencies)[CORE.name] = coreSpec
  record(manifest.devDependencies)[BUILD.name] = `file:${VENDOR_DIR}/${buildPath.split('/').pop()}`
  // The packed build package depends on @kovex/core by version; point it at the same tarball.
  manifest.pnpm = { overrides: { [CORE.name]: coreSpec } }
  await writeFile(join(context, PACKAGE_JSON), JSON.stringify(manifest, null, 2))
  await run('pnpm', LOCKFILE_ARGS, { cwd: context })
  return context
}

async function hostPort(container: string): Promise<number> {
  const mapping = await docker(['port', container, String(CONTAINER_PORT)])
  const port = Number(mapping.split(':').pop())
  assert.ok(Number.isInteger(port) && port > 0, `no host port in "${mapping}"`)
  return port
}

async function waitForStatus(url: string, path: string): Promise<Response> {
  const deadline = Date.now() + READY_TIMEOUT_MS
  for (;;) {
    try {
      const response = await fetch(`${url}${path}`)
      if (response.ok) return response
    } catch {
      // The container is still starting; the deadline decides when that becomes a failure.
    }
    if (Date.now() > deadline) throw new Error(`${path} did not answer 200 within ${READY_TIMEOUT_MS} ms`)
    await sleep(POLL_MS)
  }
}

const enabled = process.env[GATE_VARIABLE] === GATE_ON

test('the example image builds, serves its routes, and stops cleanly on SIGTERM',
  { skip: enabled ? false : `set ${GATE_VARIABLE}=${GATE_ON} to run the Docker end-to-end test` },
  async () => {
    const context = await prepareContext()
    try {
      await docker(['build', '-t', IMAGE_TAG, context])
      await docker(['run', '-d', '--name', CONTAINER_NAME, '-p', `127.0.0.1::${CONTAINER_PORT}`, IMAGE_TAG])
      const url = `http://127.0.0.1:${await hostPort(CONTAINER_NAME)}`
      const health = await waitForStatus(url, '/health')
      assert.equal(health.status, OK)
      const hello = await fetch(`${url}/hello`)
      assert.equal(hello.status, OK)
      assert.deepEqual(await hello.json(), { message: 'hello from Kovex in a container' })
      await docker(['stop', '-t', String(STOP_SECONDS), CONTAINER_NAME])
      assert.equal(await docker(['inspect', '-f', EXIT_CODE_FORMAT, CONTAINER_NAME]), '0')
    } finally {
      await docker(['rm', '-f', CONTAINER_NAME]).catch(() => undefined)
      await docker(['rmi', '-f', IMAGE_TAG]).catch(() => undefined)
      await rm(context, { recursive: true, force: true })
    }
  }
)
