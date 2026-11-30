import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createLogger, type BodyLimitFor, type RouteListing, type Transport, type TransportFactory, type RawHandler, type RawRequest, type Responder, type ReplyBody, type ResponseHeaders } from '@kovex/core'
import { Kovex } from '@kovex/core'
import { Static } from '@kovex/core/static'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DevHost, type LoadedApp } from '../src/dev/host.ts'
import { devTransport } from '../src/dev/compose.ts'
import { createReporter, type Reporter } from '../src/dev/reporter.ts'
import { FakeClock } from './helpers/fake-clock.ts'
import { present } from '../../../test-support/values.ts'

const IPV6_LOOPBACK = '::1'
const PORT_FOR_URL = 4321

describe('DevHost', () => {
  let fakeTransport: Transport
  let transportFactory: TransportFactory
  let currentHandler: RawHandler | null = null
  let started = false
  let closed = false

  before(() => {
    fakeTransport = {
      listen: async (port: number, host: string) => {
        started = true
        return { port, address: host }
      },
      close: async () => {
        closed = true
      }
    }
    transportFactory = (handler: RawHandler) => {
      currentHandler = handler
      return fakeTransport
    }
  })

  after(() => {
    currentHandler = null
    started = false
    closed = false
  })

  function makeReq(path: string, method = 'GET'): RawRequest {
    return {
      method,
      target: path,
      version: 1,
      headers: Object.assign(Object.create(null), { host: 'localhost' }),
      keepAlive: true,
      expectContinue: false,
      hasBody: false,
      body: Buffer.alloc(0),
      remoteAddress: undefined
    }
  }

  class RecordedResponse implements Responder {
    sent = false
    status = 0
    body: ReplyBody = null

    send(status: number, _headers?: ResponseHeaders, body: ReplyBody = null): number {
      this.sent = true
      this.status = status
      this.body = body
      return status
    }
  }

  const makeRes = (): RecordedResponse => new RecordedResponse()

  test('start creates transport and serves requests', async () => {
    const host = new DevHost({
      entry: '/fake/entry.ts',
      transport: transportFactory,
      clock: new FakeClock(),
      reporter: { ready: () => {}, reloaded: () => {}, failed: () => {}, restarting: () => {} },
      async loadApp() {
        const { Kovex } = await import('@kovex/core')
        const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
        app.get('/hello', () => ({ msg: 'hello' }))
        return { app, handler: () => app.handler() }
      }
    })

    await host.start(0, '127.0.0.1')
    assert.equal(started, true)

    const req = makeReq('/hello')
    const res = makeRes()
    await present(currentHandler)(req, res)
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(String(res.body)), { msg: 'hello' })

    await host.close()
    assert.equal(closed, true)
  })

  test('reload swaps handler so next request sees new route', async () => {
    let gen = 1
    const host = new DevHost({
      entry: '/fake/entry.ts',
      transport: transportFactory,
      clock: new FakeClock(),
      reporter: { ready: () => {}, reloaded: () => {}, failed: () => {}, restarting: () => {} },
      async loadApp() {
        const { Kovex } = await import('@kovex/core')
        const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
        if (gen === 1) {
          app.get('/v1', () => ({ version: 1 }))
        } else {
          app.get('/v1', () => ({ version: 1 }))
          app.get('/v2', () => ({ version: 2 }))
        }
        return { app, handler: () => app.handler() }
      }
    })

    await host.start(0, '127.0.0.1')

    let req = makeReq('/v1')
    let res = makeRes()
    await present(currentHandler)(req, res)
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(String(res.body)), { version: 1 })

    req = makeReq('/v2')
    res = makeRes()
    await present(currentHandler)(req, res)
    assert.equal(res.status, 404)

    gen = 2
    const result = await host.reload()
    assert.deepEqual(result, { kind: 'swapped', routes: 2, ms: result.ms })

    req = makeReq('/v2')
    res = makeRes()
    await present(currentHandler)(req, res)
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(String(res.body)), { version: 2 })

    await host.close()
  })

  test('in-flight request finishes on old handler during swap', async () => {
    let gen = 1
    const host = new DevHost({
      entry: '/fake/entry.ts',
      transport: transportFactory,
      clock: new FakeClock(),
      reporter: { ready: () => {}, reloaded: () => {}, failed: () => {}, restarting: () => {} },
      async loadApp() {
        const { Kovex } = await import('@kovex/core')
        const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
        if (gen === 1) {
          app.get('/slow', async () => {
            await new Promise(r => setTimeout(r, 10))
            return { gen: 1 }
          })
        } else {
          app.get('/slow', async () => {
            await new Promise(r => setTimeout(r, 10))
            return { gen: 2 }
          })
        }
        return { app, handler: () => app.handler() }
      }
    })

    await host.start(0, '127.0.0.1')

    const req = makeReq('/slow')
    const res = makeRes()
    const promise = present(currentHandler)(req, res)

    gen = 2
    await host.reload()

    await promise
    assert.equal(res.status, 200)
    assert.deepEqual(JSON.parse(String(res.body)), { gen: 1 })

    const req2 = makeReq('/slow')
    const res2 = makeRes()
    await present(currentHandler)(req2, res2)
    assert.deepEqual(JSON.parse(String(res2.body)), { gen: 2 })

    await host.close()
  })

  test('failing reload keeps previous handler and returns kept-previous', async () => {
    const host = new DevHost({
      entry: '/fake/entry.ts',
      transport: transportFactory,
      clock: new FakeClock(),
      reporter: { ready: () => {}, reloaded: () => {}, failed: () => {}, restarting: () => {} },
      async loadApp() {
        const { Kovex } = await import('@kovex/core')
        const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
        app.get('/ok', () => ({ status: 'ok' }))
        return { app, handler: () => app.handler() }
      }
    })

    await host.start(0, '127.0.0.1')

    let req = makeReq('/ok')
    let res = makeRes()
    await present(currentHandler)(req, res)
    assert.deepEqual(JSON.parse(String(res.body)), { status: 'ok' })

    let callCount = 0
    const flakyHost = new DevHost({
      entry: '/fake/entry.ts',
      transport: transportFactory,
      clock: new FakeClock(),
      reporter: { ready: () => {}, reloaded: () => {}, failed: () => {}, restarting: () => {} },
      async loadApp() {
        callCount++
        if (callCount === 2) throw new Error('Simulated load failure')
        const { Kovex } = await import('@kovex/core')
        const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
        if (callCount === 1) {
          app.get('/ok', () => ({ status: 'ok', gen: 1 }))
        } else {
          app.get('/ok', () => ({ status: 'ok', gen: 3 }))
        }
        return { app, handler: () => app.handler() }
      }
    })

    await flakyHost.start(0, '127.0.0.1')

    req = makeReq('/ok')
    res = makeRes()
    await present(currentHandler)(req, res)
    assert.deepEqual(JSON.parse(String(res.body)), { status: 'ok', gen: 1 })

    const failResult = await flakyHost.reload()
    assert.equal(failResult.kind, 'kept-previous')
    assert.ok(failResult.error instanceof Error)
    assert.equal(failResult.error.message, 'Simulated load failure')

    req = makeReq('/ok')
    res = makeRes()
    await present(currentHandler)(req, res)
    assert.deepEqual(JSON.parse(String(res.body)), { status: 'ok', gen: 1 })

    await flakyHost.close()
  })

  test('first start fails fast if initial load fails', async () => {
    const failingHost = new DevHost({
      entry: '/fake/entry.ts',
      transport: transportFactory,
      clock: new FakeClock(),
      reporter: { ready: () => {}, reloaded: () => {}, failed: () => {}, restarting: () => {} },
      async loadApp() {
        throw new Error('Initial load failed')
      }
    })

    await assert.rejects(
      failingHost.start(0, '127.0.0.1'),
      /Initial load failed/
    )
  })

  test('keep-alive connection sees new version on next request', async () => {
    let gen = 1
    const host = new DevHost({
      entry: '/fake/entry.ts',
      transport: transportFactory,
      clock: new FakeClock(),
      reporter: { ready: () => {}, reloaded: () => {}, failed: () => {}, restarting: () => {} },
      async loadApp() {
        const { Kovex } = await import('@kovex/core')
        const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
        app.get('/keepalive', () => ({ gen }))
        return { app, handler: () => app.handler() }
      }
    })

    await host.start(0, '127.0.0.1')

    let req = makeReq('/keepalive')
    let res = makeRes()
    await present(currentHandler)(req, res)
    assert.deepEqual(JSON.parse(String(res.body)), { gen: 1 })

    gen = 2
    await host.reload()

    req = makeReq('/keepalive')
    res = makeRes()
    await present(currentHandler)(req, res)
    assert.deepEqual(JSON.parse(String(res.body)), { gen: 2 })

    await host.close()
  })
})

const ENTRY = '/fake/entry.ts'
const HOST = '127.0.0.1'
const LOAD_MS = 42
const NO_ROUTES: readonly RouteListing[] = []

const silentTransport: TransportFactory = () => ({
  listen: async (port, address) => ({ port, address }),
  close: async () => undefined
})

class RecordingReporter implements Reporter {
  readonly failures: Error[] = []
  readonly reloadTimes: number[] = []
  readonly readyTimes: number[] = []

  ready(_host: string, _port: number, ms: number): void {
    this.readyTimes.push(ms)
  }
  reloaded(_routes: number, ms: number): void {
    this.reloadTimes.push(ms)
  }
  failed(error: Error): void {
    this.failures.push(error)
  }
  restarting(): void {}
}

class FakeApp {
  closes = 0
  readonly #closeFailure: Error | undefined
  readonly #reply: RawHandler

  constructor(status: number, closeFailure?: Error) {
    this.#closeFailure = closeFailure
    this.#reply = (_req, res) => res.send(status)
  }

  routes(): readonly RouteListing[] {
    return NO_ROUTES
  }
  handler(): RawHandler {
    return this.#reply
  }
  bodyLimitFor(): BodyLimitFor {
    return () => undefined
  }
  async close(): Promise<void> {
    this.closes += 1
    if (this.#closeFailure !== undefined) throw this.#closeFailure
  }
}

function loaded(app: FakeApp): LoadedApp {
  return { app, handler: () => app.handler() }
}

// Hands out the given apps in order; a string stands for a load that rejects with that value.
function loaderOf(steps: readonly (FakeApp | string)[], clock?: FakeClock) {
  const queue = [...steps]
  return async (): Promise<LoadedApp> => {
    clock?.advance(LOAD_MS)
    const step = queue.shift()
    if (step === undefined) throw new Error('no more apps to load')
    if (typeof step === 'string') throw step
    return loaded(step)
  }
}

function hostWith(steps: readonly (FakeApp | string)[]) {
  const reporter = new RecordingReporter()
  const clock = new FakeClock()
  const served: RawHandler[] = []
  const transport: TransportFactory = (handler, bodyLimitFor) => {
    served.push(handler)
    return silentTransport(handler, bodyLimitFor)
  }
  const host = new DevHost({ entry: ENTRY, transport, reporter, clock, loadApp: loaderOf(steps, clock) })
  const statusNow = async (): Promise<number> => {
    let status = 0
    const responder = { sent: false, send: (code: number) => (status = code) }
    for (const handler of served) await handler(REQUEST, responder)
    return status
  }
  return { host, reporter, statusNow }
}

const HTTP_11 = 1

const REQUEST: RawRequest = {
  method: 'GET',
  target: '/',
  version: HTTP_11,
  headers: Object.create(null),
  keepAlive: true,
  expectContinue: false,
  hasBody: false,
  body: Buffer.alloc(0),
  remoteAddress: undefined
}

const FIRST_STATUS = 200
const SECOND_STATUS = 201

describe('DevHost closes what it replaces', () => {
  test('the previous app is closed after a successful reload', async () => {
    const first = new FakeApp(FIRST_STATUS)
    const second = new FakeApp(SECOND_STATUS)
    const { host } = hostWith([first, second])
    await host.start(0, HOST)
    await host.reload()
    assert.equal(first.closes, 1)
    assert.equal(second.closes, 0)
  })

  test('a failed reload closes nothing and keeps serving the old app', async () => {
    const first = new FakeApp(FIRST_STATUS)
    const { host, statusNow } = hostWith([first, 'x'])
    await host.start(0, HOST)
    const result = await host.reload()
    assert.equal(result.kind, 'kept-previous')
    assert.equal(first.closes, 0)
    assert.equal(await statusNow(), FIRST_STATUS)
  })

  test('a failing close is reported and the new app serves', async () => {
    const closeFailure = new Error('close hook failed')
    const { host, reporter, statusNow } = hostWith([new FakeApp(FIRST_STATUS, closeFailure), new FakeApp(SECOND_STATUS)])
    await host.start(0, HOST)
    const result = await host.reload()
    assert.equal(result.kind, 'swapped')
    assert.deepEqual(reporter.failures, [closeFailure])
    assert.equal(await statusNow(), SECOND_STATUS)
  })

  test('reload duration comes from the injected clock', async () => {
    const { host, reporter } = hostWith([new FakeApp(FIRST_STATUS), new FakeApp(SECOND_STATUS)])
    await host.start(0, HOST)
    const result = await host.reload()
    assert.equal(result.ms, LOAD_MS)
    assert.deepEqual(reporter.reloadTimes, [LOAD_MS])
    assert.deepEqual(reporter.readyTimes, [LOAD_MS])
  })

  test('a non-Error rejection is reported as an Error', async () => {
    const { host, reporter } = hostWith([new FakeApp(FIRST_STATUS), 'x'])
    await host.start(0, HOST)
    const result = await host.reload()
    assert.equal(result.kind, 'kept-previous')
    assert.deepEqual(reporter.failures.map((failure) => failure instanceof Error && failure.message), ['x'])
  })
})

describe('DevHost on the dev transport', () => {
  const KIB = 1024
  const LARGE_FILE_BYTES = 100 * KIB
  const LARGE_FILE_NAME = 'large.bin'
  const LOOPBACK = '127.0.0.1'
  let folder = ''
  let host: DevHost | undefined

  before(() => { folder = mkdtempSync(join(tmpdir(), 'kovex-dev-static-')) })
  after(async () => {
    await host?.close()
    rmSync(folder, { recursive: true, force: true })
  })

  test('the ready URL brackets an IPv6 host', async () => {
    const written: string[] = []
    const reporter = createReporter({ write: (text) => written.push(text), now: () => 0 })
    host = new DevHost({
      entry: '/fake/entry.ts', reporter, clock: new FakeClock(),
      transport: () => ({ listen: async (port, address) => ({ port, address }), close: async () => {} }),
      loadApp: async () => {
        const app = new Kovex({ handleSignals: false, banner: false, logRequests: false, logger: createLogger({ level: 'silent' }) })
        return { app, handler: () => app.handler() }
      }
    })
    await host.start(PORT_FOR_URL, IPV6_LOOPBACK)
    assert.ok(written.join('').includes(`http://[${IPV6_LOOPBACK}]:${PORT_FOR_URL}/`))
  })

  test('kovex dev serves a static file over 64 KiB', async () => {
    const content = Buffer.alloc(LARGE_FILE_BYTES, 'k')
    writeFileSync(join(folder, LARGE_FILE_NAME), content)
    let servedPort = 0
    const reporter: Reporter = { ready: (_host, port) => { servedPort = port }, reloaded: () => {}, failed: () => {}, restarting: () => {} }
    host = new DevHost({
      entry: '/fake/entry.ts', transport: devTransport, reporter, clock: new FakeClock(),
      loadApp: async () => {
        const app = new Kovex({ handleSignals: false, banner: false, logRequests: false, logger: createLogger({ level: 'silent' }) })
        app.install(Static, { root: folder })
        return { app, handler: () => app.handler() }
      }
    })
    await host.start(0, LOOPBACK)
    const response = await fetch(`http://${LOOPBACK}:${servedPort}/${LARGE_FILE_NAME}`)
    assert.equal(response.status, 200)
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), content)
  })
})
