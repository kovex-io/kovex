import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import type { RawHandler, TransportFactory } from '@kovex/core'
import { DevChild, Generation, ReloadCounter, reduceBatch } from '../src/dev/dev-child.ts'
import { ChangeAction, ExitCode, MAX_HOT_RELOADS } from '../src/dev/constants.ts'
import { classify, createDefaultRules } from '../src/dev/classify.ts'
import type { LoadAppFn } from '../src/dev/host.ts'
import type { Reporter } from '../src/dev/reporter.ts'
import type { Watcher, WatchListener } from '../src/dev/watcher.ts'
import type { TypecheckRunner } from '../src/dev/typecheck.ts'
import { FakeClock } from './helpers/fake-clock.ts'

const ENTRY = '/work/app/src/app.ts'
const ROUTE_FILE = '/work/app/src/routes.ts'
const PACKAGE_JSON = '/work/app/package.json'
const IGNORED_FILE = '/work/app/node_modules/pkg/index.ts'
const SETTLE_ROUNDS = 5
const FIRST_RELOAD_GENERATION = 1
const RULES = createDefaultRules({ root: '/work/app', entryPath: ENTRY, isLoaded: () => true })

async function settle(): Promise<void> {
  for (let round = 0; round < SETTLE_ROUNDS; round++) {
    await new Promise((resolve) => setImmediate(resolve))
  }
}

class FakeWatcher implements Watcher {
  readonly #listeners: WatchListener[] = []
  closed = false

  on(listener: WatchListener): void {
    this.#listeners.push(listener)
  }

  close(): void {
    this.closed = true
  }

  deliver(paths: readonly string[]): void {
    for (const listener of this.#listeners) listener(paths)
  }
}

class FakeTypecheck implements TypecheckRunner {
  started = false
  stopped = false

  start(): void {
    this.started = true
  }

  async stop(): Promise<void> {
    this.stopped = true
  }
}

class FakeReporter implements Reporter {
  readonly restarts: string[] = []
  readonly failures: string[] = []

  ready(): void {}
  reloaded(): void {}

  failed(error: Error): void {
    this.failures.push(error.message)
  }

  restarting(reason: string): void {
    this.restarts.push(reason)
  }
}

class FakeLoader {
  #loads = 0
  #failures = 0
  #hold: Promise<void> | undefined

  get loads(): number {
    return this.#loads
  }

  failNextLoad(): void {
    this.#failures++
  }

  // Holds the next load until the returned function is called.
  holdNextLoad(): () => void {
    let release: () => void = () => undefined
    this.#hold = new Promise<void>((resolve) => {
      release = resolve
    })
    return () => release()
  }

  readonly loadApp: LoadAppFn = async () => {
    this.#loads++
    const hold = this.#hold
    this.#hold = undefined
    if (hold !== undefined) await hold
    if (this.#failures > 0) {
      this.#failures--
      throw new Error('syntax error in routes.ts:3')
    }
    const handler: RawHandler = () => undefined
    return { app: { routes: () => [], handler: () => handler, bodyLimitFor: () => () => undefined, close: async () => undefined }, handler: () => handler }
  }
}

const fakeTransport: TransportFactory = () => ({
  listen: async (port) => ({ port, address: '127.0.0.1' }),
  close: async () => undefined
})

function buildChild(options: { maxHotReloads?: number } = {}) {
  const watcher = new FakeWatcher()
  const reporter = new FakeReporter()
  const typecheck = new FakeTypecheck()
  const loader = new FakeLoader()
  const generation = new Generation()
  const exits: ExitCode[] = []
  const child = new DevChild({
    entry: ENTRY,
    port: 0,
    host: '127.0.0.1',
    reporter,
    transport: fakeTransport,
    clock: new FakeClock(),
    loadApp: loader.loadApp,
    watcher,
    typecheck,
    classify: (path) => classify(path, RULES),
    generation,
    maxHotReloads: options.maxHotReloads ?? MAX_HOT_RELOADS,
    exit: (code) => exits.push(code)
  })
  return { child, watcher, reporter, typecheck, loader, generation, exits }
}

describe('reduceBatch', () => {
  test('restart wins over hot, hot wins over ignore, and an empty batch is ignored', () => {
    assert.equal(reduceBatch([ChangeAction.Ignore, ChangeAction.Restart, ChangeAction.Hot]), ChangeAction.Restart)
    assert.equal(reduceBatch([ChangeAction.Ignore, ChangeAction.Hot]), ChangeAction.Hot)
    assert.equal(reduceBatch([ChangeAction.Ignore]), ChangeAction.Ignore)
    assert.equal(reduceBatch([]), ChangeAction.Ignore)
  })
})

describe('Generation and ReloadCounter', () => {
  test('a generation hands out an increasing number on each next()', () => {
    const generation = new Generation()
    assert.equal(generation.current(), 0)
    assert.equal(generation.next(), 1)
    assert.equal(generation.current(), 1)
  })

  test('a reload counter is exhausted once it has recorded its maximum', () => {
    const counter = new ReloadCounter(2)
    assert.equal(counter.exhausted, false)
    counter.record()
    counter.record()
    assert.equal(counter.exhausted, true)
  })
})

describe('DevChild', () => {
  test('start loads the app once and starts the type checker', async () => {
    const { child, loader, typecheck } = buildChild()
    await child.start()
    assert.equal(loader.loads, 1)
    assert.equal(typecheck.started, true)
    await child.stop()
  })

  test('a batch with package.json and a route file restarts once and does not reload', async () => {
    const { child, watcher, loader, reporter, exits } = buildChild()
    await child.start()
    watcher.deliver([ROUTE_FILE, PACKAGE_JSON])
    await settle()

    assert.deepEqual(exits, [ExitCode.Restart])
    assert.equal(loader.loads, 1, 'no hot reload happens before a restart')
    assert.equal(reporter.restarts.length, 1)
  })

  test('the entry file itself requests a restart', async () => {
    const { child, watcher, exits } = buildChild()
    await child.start()
    watcher.deliver([ENTRY])
    await settle()
    assert.deepEqual(exits, [ExitCode.Restart])
  })

  test('a hot batch reloads once and bumps the generation once', async () => {
    const { child, watcher, loader, generation, exits } = buildChild()
    await child.start()
    watcher.deliver([ROUTE_FILE])
    await settle()

    assert.equal(loader.loads, 2)
    assert.equal(generation.current(), FIRST_RELOAD_GENERATION)
    assert.deepEqual(exits, [])
    await child.stop()
  })

  test('after maxHotReloads the next hot change requests a restart', async () => {
    const { child, watcher, reporter, exits } = buildChild({ maxHotReloads: 1 })
    await child.start()
    watcher.deliver([ROUTE_FILE])
    await settle()
    watcher.deliver([ROUTE_FILE])
    await settle()

    assert.deepEqual(exits, [ExitCode.Restart])
    assert.match(reporter.restarts[0] ?? '', /max hot reloads \(1\)/)
  })

  test('a failed reload keeps the previous handler and does not exit', async () => {
    const { child, watcher, loader, reporter, exits } = buildChild()
    await child.start()
    loader.failNextLoad()
    watcher.deliver([ROUTE_FILE])
    await settle()

    assert.deepEqual(exits, [])
    assert.equal(reporter.failures.length, 1)
    assert.match(reporter.failures[0] ?? '', /syntax error/)
    await child.stop()
  })

  test('an ignored batch does nothing', async () => {
    const { child, watcher, loader, exits } = buildChild()
    await child.start()
    watcher.deliver([IGNORED_FILE])
    await settle()

    assert.equal(loader.loads, 1)
    assert.deepEqual(exits, [])
    await child.stop()
  })

  test('a batch that arrives during a reload waits for it to finish', async () => {
    const { child, watcher, loader } = buildChild()
    await child.start()
    const release = loader.holdNextLoad()
    watcher.deliver([ROUTE_FILE])
    watcher.deliver([ROUTE_FILE])
    await settle()
    assert.equal(loader.loads, 2, 'the second reload has not started while the first is held')

    release()
    await settle()
    assert.equal(loader.loads, 3)
    await child.stop()
  })

  test('a change delivered while the app is starting is applied after the start', async () => {
    const { child, watcher, loader, generation } = buildChild()
    const release = loader.holdNextLoad()
    const starting = child.start()
    await settle()
    watcher.deliver([ROUTE_FILE])
    release()
    await starting
    await settle()
    assert.equal(generation.current(), FIRST_RELOAD_GENERATION)
    await child.stop()
  })

  test('a change delivered while a start is failing does not reload and does not reject', async () => {
    const { child, watcher, loader, generation } = buildChild()
    loader.failNextLoad()
    const release = loader.holdNextLoad()
    const starting = child.start()
    starting.catch(() => undefined)
    await settle()
    watcher.deliver([ROUTE_FILE])
    release()
    await assert.rejects(starting, /syntax error/)
    await settle()
    assert.equal(generation.current(), 0)
    assert.equal(loader.loads, 1)
  })

  test('stop closes the watcher and the type checker', async () => {
    const { child, watcher, typecheck } = buildChild()
    await child.start()
    await child.stop()
    assert.equal(watcher.closed, true)
    assert.equal(typecheck.stopped, true)
  })
})
