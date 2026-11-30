import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { rm, symlink } from 'node:fs/promises'
import { join } from 'node:path'
import { routesSource, createFixture, DevServer, freePort, killLiveChildren, sleep, spawnDev, until, type Fixture } from './helpers/dev-fixture.ts'
import { commandOf, descendantPids, isRunning } from './helpers/process-tree.ts'
import { DEV_HOST, ExitCode, TYPECHECK_ARGS } from '../src/dev/constants.ts'
import { jsonOf } from '../../../test-support/values.ts'
import { INTERRUPT_BUDGET_MS, TYPE_ERROR_BUDGET_MS } from './helpers/dev-budgets.ts'

const FIRST_REPLY = 'v1'
const IPV4_LOOPBACK = '127.0.0.1'
const SECOND_REPLY = 'v2'
const THIRD_REPLY = 'v3'
const FOURTH_REPLY = 'v4'
const HELLO = '/hello'
const SLOW = '/hello/slow'
const TYPE_ERROR_LINE = 'error TS2322'
const RELOAD_CAP = 2
const IN_FLIGHT_HEAD_START_MS = 100
const PORT_IN_USE_EXIT = ExitCode.Usage
const PORT_IN_USE_WAIT_MS = 8000
const PORT_IN_USE_TEXT = 'is in use'
const HTTP_NOT_FOUND = 404
const HTTP_OK = 200
const DOCS_ENTRY_SOURCE = `import { Kovex } from '@kovex/core'
import { Docs } from '@kovex/core/docs'

const app = new Kovex()
app.install(Docs, { info: { title: 'Fixture API', version: '1.0.0' } })

export default app
`
const RETRY_OBSERVE_MS = 3000
const NOT_AN_APP_TEXT = 'does not export a Kovex app'
const RUNNING = 'running'
const TYPECHECK_COMMAND_TAIL = TYPECHECK_ARGS.join(' ')
// Printed by tsc --watch once it is idle; before that it is still starting and dies with its parent.
const TYPECHECK_WATCHING = /Watching for file changes/
const DESCENDANT_EXIT_BUDGET_MS = 3000
const NO_SIGNALS_PLATFORM = 'win32'
const RELOAD_LINE = /reloaded \d+ routes/g
const STATE_WRITE_INTERVAL_MS = 100
const STATE_WRITE_OBSERVE_MS = 2000
const STATE_FILE = 'state.json'
const BUNDLE_FILE = 'server.js'
const LINK_SUFFIX = '-link'
const SETTLE_MS = 500
const CRASH_RECOVERY_TIMEOUT_MS = 5000

afterEach(() => {
  killLiveChildren()
})

async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const fixture = await createFixture()
  try {
    await run(fixture)
  } finally {
    await fixture.remove()
  }
}

describe('kovex dev, end to end', () => {
  test('editing a decorated route changes the response and keeps the same PID', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        const before = await server.get(HELLO)
        assert.equal(before?.reply, FIRST_REPLY)

        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY }))
        assert.equal(await server.waitForReply(HELLO, SECOND_REPLY), true, 'the edit should reach the next request')
        assert.equal((await server.get(HELLO))?.pid, before?.pid, 'a hot reload keeps the same process')
      } finally {
        await server.stop()
      }
    })
  })

  test('a syntax error keeps the old response, prints file and line, and a fix recovers', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        await fixture.write('src/routes.ts', 'export const broken = \n')
        assert.equal(await server.waitForOutput(/routes\.ts:\d+:\d+/), true, 'the error names the file and line')
        assert.equal((await server.get(HELLO))?.reply, FIRST_REPLY, 'the previous version keeps answering')

        await fixture.write('src/routes.ts', routesSource({ reply: THIRD_REPLY }))
        assert.equal(await server.waitForReply(HELLO, THIRD_REPLY), true, 'a fixed file recovers')
      } finally {
        await server.stop()
      }
    })
  })

  test('a throw at import keeps the previous version serving', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY, extra: "throw new Error('import failed')" }))
        assert.equal(await server.waitForOutput(/import failed/), true)
        assert.equal((await server.get(HELLO))?.reply, FIRST_REPLY)
      } finally {
        await server.stop()
      }
    })
  })

  test('a duplicate route is reported and the old version stays', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY, duplicate: true }))
        assert.equal(await server.waitForOutput(/duplicate/i), true)
        assert.equal((await server.get(HELLO))?.reply, FIRST_REPLY)
      } finally {
        await server.stop()
      }
    })
  })

  test('editing package.json restarts the child (new PID) and the server answers again', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        const before = await server.get(HELLO)
        await fixture.write('package.json', JSON.stringify({ name: 'kovex-dev-fixture', type: 'module', private: true, version: '2.0.0' }))
        assert.equal(await server.waitForOutput(/package\.json changed \(full restart\)/), true)
        assert.equal(await server.waitForReply(HELLO, FIRST_REPLY), true)
        assert.notEqual((await server.get(HELLO))?.pid, before?.pid, 'a restart runs in a new process')
      } finally {
        await server.stop()
      }
    })
  })

  test('after the reload cap the child restarts itself', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false, maxHotReloads: RELOAD_CAP })
      try {
        const before = await server.get(HELLO)
        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY }))
        assert.equal(await server.waitForReply(HELLO, SECOND_REPLY), true)
        await fixture.write('src/routes.ts', routesSource({ reply: THIRD_REPLY }))
        assert.equal(await server.waitForReply(HELLO, THIRD_REPLY), true)

        await fixture.write('src/routes.ts', routesSource({ reply: FOURTH_REPLY }))
        assert.equal(await server.waitForOutput(/max hot reloads \(2\) reached/), true)
        assert.equal(await server.waitForReply(HELLO, FOURTH_REPLY), true)
        assert.notEqual((await server.get(HELLO))?.pid, before?.pid)
      } finally {
        await server.stop()
      }
    })
  })

  test('a handler that throws in a timer crashes the child and it serves again', async () => {
    await withFixture(async (fixture) => {
      const marker = join(fixture.dir, 'crash-once')
      const crashOnce = `import { existsSync as exists, unlinkSync as remove } from 'node:fs'\nif (exists('${marker}')) { remove('${marker}'); setTimeout(() => { throw new Error('boom from timer') }, 10) }`
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        await fixture.write('crash-once', '')
        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY, prelude: crashOnce }))
        assert.equal(await server.waitForOutput(/boom from timer/), true, 'the crash is reported')
        const restarted = await until(() => existsSync(marker) === false)
        assert.equal(restarted, true)
        assert.equal(await server.waitForReply(HELLO, SECOND_REPLY, CRASH_RECOVERY_TIMEOUT_MS), true, 'serving again after the crash')
      } finally {
        await server.stop()
      }
    })
  })

  test('a port that is in use is reported once, with the next free port, and not retried', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const blocker = createServer()
      const port = await freePort()
      // The blocker must hold the same host the dev server binds, or the port is not in conflict.
      await new Promise<void>((resolve) => blocker.listen(port, DEV_HOST, () => resolve()))
      try {
        const child = spawnDev(fixture.entry, port, { typecheck: false })
        let output = ''
        child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString() })
        child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString() })
        const code = await Promise.race([
          new Promise<number | null>((resolve) => child.on('exit', (exitCode) => resolve(exitCode))),
          sleep(PORT_IN_USE_WAIT_MS).then(() => 'still running' as const)
        ])
        if (code === 'still running') child.kill('SIGKILL')
        assert.notEqual(code, 'still running', 'a port in conflict must end the process, not leave it running')

        assert.equal(code, PORT_IN_USE_EXIT)
        assert.equal(output.split(PORT_IN_USE_TEXT).length - 1, 1, `expected one report, got: ${output}`)
      } finally {
        blocker.close()
      }
    })
  })

  test('SIGINT exits 130 within 2 s and frees the port', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      const port = server.port
      const started = Date.now()
      const code = await server.stop()
      const elapsed = Date.now() - started

      assert.equal(code, ExitCode.Interrupted)
      assert.ok(elapsed < INTERRUPT_BUDGET_MS, `exit took ${elapsed} ms`)
      assert.equal(await server.get(HELLO), undefined, 'nothing answers after the exit')
      await assertPortFree(port)
    })
  })

  test('an entry without a default Kovex app fails once with usage and is not retried', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/not-an-app.ts', 'export const value = 1\n')
      const child = spawnDev(join(fixture.dir, 'src/not-an-app.ts'), await freePort(), { typecheck: false })
      let output = ''
      child.stdout.on('data', (chunk: Buffer) => { output += chunk.toString() })
      child.stderr.on('data', (chunk: Buffer) => { output += chunk.toString() })
      const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)))
      const outcome = await Promise.race([exited, sleep(RETRY_OBSERVE_MS).then(() => RUNNING)])

      assert.equal(outcome, ExitCode.Usage)
      assert.equal(output.split(NOT_AN_APP_TEXT).length - 1, 1, 'the error is printed once, not per retry')
    })
  })

  test('/docs in dev answers text/html with the pinned Swagger UI assets', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/docs-app.ts', DOCS_ENTRY_SOURCE)
      const server = await DevServer.start(join(fixture.dir, 'src', 'docs-app.ts'), { typecheck: false })
      try {
        const res = await fetch(`http://${DEV_HOST}:${server.port}/docs`)
        const body = await res.text()
        assert.equal(res.status, HTTP_OK)
        assert.match(res.headers.get('content-type') ?? '', /text\/html/)
        assert.ok(body.includes('integrity="sha384-'), 'the assets are pinned')
      } finally {
        await server.stop()
      }
    })
  })

  test('the dev server answers on 127.0.0.1', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        const res = await fetch(`http://${IPV4_LOOPBACK}:${server.port}/nope`)
        assert.equal(res.status, HTTP_NOT_FOUND)
      } finally {
        await server.stop()
      }
    })
  })

  test('an unknown route in dev returns 404 problem+json without a stack', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        const res = await fetch(`http://${DEV_HOST}:${server.port}/nope`)
        const body = await jsonOf(res)
        assert.equal(res.status, HTTP_NOT_FOUND)
        assert.match(res.headers.get('content-type') ?? '', /problem\+json/)
        assert.equal(body.stack, undefined, 'a client error must not show file paths')
        assert.equal(typeof body.detail, 'string')
      } finally {
        await server.stop()
      }
    })
  })

  test('Ctrl+C with type checking on exits within 2 s and frees the port', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry)
      const port = server.port
      const started = Date.now()
      const code = await server.interruptAsTerminal()
      const elapsed = Date.now() - started

      assert.equal(code, ExitCode.Interrupted)
      assert.ok(elapsed < INTERRUPT_BUDGET_MS, `exit took ${elapsed} ms`)
      await assertPortFree(port)
    })
  })

  test('SIGTERM to the supervisor leaves no descendant running', { skip: process.platform === NO_SIGNALS_PLATFORM }, async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry)
      assert.ok(await server.waitForOutput(TYPECHECK_WATCHING), 'the type checker finished its first pass')
      const descendants = descendantPids(server.pid)
      assert.ok(descendants.some((pid) => commandOf(pid).endsWith(TYPECHECK_COMMAND_TAIL)), 'the type checker is a descendant')

      await server.signalSupervisor('SIGTERM')

      const allGone = await until(() => !descendants.some(isRunning), DESCENDANT_EXIT_BUDGET_MS)
      assert.ok(allGone, `still running: ${descendants.filter(isRunning).join(', ')}`)
    })
  })

  test('a type error in a route file is printed within 2 s while the server keeps answering', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry)
      try {
        // The budget is from a save to a running checker; a save during tsc's first pass can be read before its watch begins.
        assert.ok(await server.waitForOutput(TYPECHECK_WATCHING), 'the type checker finished its first pass')
        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY, extra: "export const bad: number = 'not a number'" }))
        const started = Date.now()
        assert.equal(await server.waitForOutput(new RegExp(TYPE_ERROR_LINE), TYPE_ERROR_BUDGET_MS), true)
        assert.ok(Date.now() - started <= TYPE_ERROR_BUDGET_MS)
        // Types never gate a reload: the runtime swap happens and the server answers with the new version.
        assert.equal(await server.waitForReply(HELLO, SECOND_REPLY), true, 'the server keeps answering')
      } finally {
        await server.stop()
      }
    })
  })

  test('an in-flight request finishes on the old handler during a swap', async () => {
    await withFixture(async (fixture) => {
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        const slow = server.get(SLOW)
        await sleep(IN_FLIGHT_HEAD_START_MS)
        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY }))
        assert.equal(await server.waitForReply(HELLO, SECOND_REPLY), true, `the swap never answered; output: ${server.output}`)
        assert.equal((await slow)?.reply, FIRST_REPLY, 'the in-flight request finished on the old version')
      } finally {
        await server.stop()
      }
    })
  })

  test('an app that writes a .json file every 100 ms does not reload', async () => {
    await withFixture(async (fixture) => {
      const stateWriter = `import { writeFileSync as writeState } from 'node:fs'
globalThis.stateWriter ??= setInterval(() => {
  writeState('${join(fixture.dir, 'src', STATE_FILE)}', JSON.stringify({ at: Date.now() }))
  writeState('${join(fixture.dir, BUNDLE_FILE)}', '// written by the app')
}, ${STATE_WRITE_INTERVAL_MS})`
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY, prelude: stateWriter }))
      const server = await DevServer.start(fixture.entry, { typecheck: false })
      try {
        await sleep(STATE_WRITE_OBSERVE_MS)
        assert.equal(existsSync(join(fixture.dir, 'src', STATE_FILE)), true, 'the app wrote its state file')
        assert.deepEqual(server.output.match(RELOAD_LINE) ?? [], [], server.output)

        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY }))
        assert.equal(await server.waitForReply(HELLO, SECOND_REPLY), true, 'a loaded file still reloads')
      } finally {
        await server.stop()
      }
    })
  })

  test('hot reload works when the project is reached through a symlink', async () => {
    await withFixture(async (fixture) => {
      const link = `${fixture.dir}${LINK_SUFFIX}`
      await symlink(fixture.dir, link, 'dir')
      await fixture.write('src/routes.ts', routesSource({ reply: FIRST_REPLY }))
      const server = await DevServer.start(join(link, 'src', 'app.ts'), { typecheck: false })
      try {
        const before = await server.get(HELLO)
        assert.equal(before?.reply, FIRST_REPLY)
        const mark = server.mark()

        await fixture.write('src/routes.ts', routesSource({ reply: SECOND_REPLY }))
        assert.equal(await server.waitForReply(HELLO, SECOND_REPLY), true, 'the edit reaches the next request')
        assert.equal((await server.get(HELLO))?.pid, before?.pid, 'a hot reload keeps the same process')
        await sleep(SETTLE_MS)
        assert.equal(server.output.slice(mark).match(RELOAD_LINE)?.length, 1, server.output)
      } finally {
        await server.stop()
        await rm(link, { force: true })
      }
    })
  })
})

async function assertPortFree(port: number): Promise<void> {
  const probe = createServer()
  await new Promise<void>((resolve, reject) => {
    probe.once('error', reject)
    probe.listen(port, () => resolve())
  })
  await new Promise<void>((resolve) => probe.close(() => resolve()))
}
