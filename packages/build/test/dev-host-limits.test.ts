import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, route, createLogger, HttpMethod, HttpStatus, type BodyLimitFor, type TransportFactory } from '@kovex/core'
import { KovexHttpServer } from '@kovex/core/server'
import { DevHost, type ReloadResult } from '../src/dev/host.ts'
import type { Reporter } from '../src/dev/reporter.ts'
import { FakeClock } from './helpers/fake-clock.ts'
import { statusForDeclaredUpload } from './helpers/refused-upload.ts'

const LOOPBACK = '127.0.0.1'
const KIB = 1024
const MIB = KIB * KIB
const DEFAULT_LIMIT_BYTES = MIB
const ROUTE_LIMIT_BYTES = 2 * MIB
const BODY_ABOVE_DEFAULT_BYTES = 1.5 * MIB
const BODY_JUST_OVER_DEFAULT_BYTES = DEFAULT_LIMIT_BYTES + KIB
const BODY_UNDER_RELOADED_LIMIT_BYTES = 2 * KIB
const RELOADED_LIMIT_BYTES = KIB
const UPLOAD = '/upload'
const PLAIN = '/plain'
const USER_BY_ID = '/users/:id'
const USER_ME = '/users/me'
const USER_SEVEN = '/users/7'
const FILES_WILDCARD = '/files/*'
const FILE_SMALL = '/files/small'
const FILE_SMALL_SLASH = '/files/small/'

type Declare = (app: Kovex) => void

class ListeningHost {
  readonly #lookups: string[] = []
  readonly #generations: Declare[]
  readonly #host: DevHost
  #port = 0

  constructor(generations: Declare[]) {
    this.#generations = generations
    const transport: TransportFactory = (handler, bodyLimitFor) => new KovexHttpServer({ handler, bodyLimitFor: this.#recording(bodyLimitFor) })
    const reporter: Reporter = { ready: (_host, port) => { this.#port = port }, reloaded: () => {}, failed: () => {}, restarting: () => {} }
    this.#host = new DevHost({
      entry: '/fake/entry.ts', transport, reporter, clock: new FakeClock(),
      loadApp: async () => {
        const app = new Kovex({ handleSignals: false, banner: false, logRequests: false, logger: createLogger({ level: 'silent' }) })
        this.#generations[0]?.(app)
        if (this.#generations.length > 1) this.#generations.shift()
        return { app, handler: () => app.handler() }
      }
    })
  }

  get lookups(): readonly string[] {
    return this.#lookups
  }

  start(): Promise<void> {
    return this.#host.start(0, LOOPBACK)
  }

  reload(): Promise<ReloadResult> {
    return this.#host.reload()
  }

  close(): Promise<void> {
    return this.#host.close()
  }

  sendRefused(path: string, bytes: number): Promise<number> {
    return statusForDeclaredUpload(this.#port, LOOPBACK, path, bytes)
  }

  async send(method: string, path: string, bytes: number): Promise<number> {
    const port = this.#port
    const body = method === HttpMethod.GET ? undefined : new Uint8Array(bytes)
    return (await fetch(`http://${LOOPBACK}:${port}${path}`, { method, body })).status
  }

  #recording(bodyLimitFor: BodyLimitFor): BodyLimitFor {
    return (method, target) => {
      this.#lookups.push(`${method} ${target}`)
      return bodyLimitFor(method, target)
    }
  }
}

const declareUpload = (limit: number): Declare => (app) => {
  app.post(UPLOAD, route({ bodyLimit: limit }), (ctx) => String(ctx.rawBody.length))
  app.post(PLAIN, (ctx) => String(ctx.rawBody.length))
  app.get(PLAIN, () => 'ok')
}

const declareShadowed = (limit: number): Declare => (app) => {
  const echo = (ctx: { rawBody: Uint8Array }): string => String(ctx.rawBody.length)
  app.post(USER_ME, echo)
  app.post(USER_BY_ID, route({ bodyLimit: limit }), echo)
  app.post(FILE_SMALL, echo)
  app.post(FILES_WILDCARD, route({ bodyLimit: limit }), echo)
}

describe('DevHost route body limits', () => {
  let current: ListeningHost | undefined

  async function started(...generations: Declare[]): Promise<ListeningHost> {
    current = new ListeningHost(generations)
    await current.start()
    return current
  }

  afterEach(async () => {
    await current?.close()
  })

  test('a route with its own bodyLimit accepts a body above the default', async () => {
    const host = await started(declareUpload(ROUTE_LIMIT_BYTES))
    assert.equal(await host.send(HttpMethod.POST, UPLOAD, BODY_ABOVE_DEFAULT_BYTES), HttpStatus.OK)
  })

  test('a route without bodyLimit still refuses a body over the default', async () => {
    const host = await started(declareUpload(ROUTE_LIMIT_BYTES))
    assert.equal(await host.sendRefused(PLAIN, BODY_JUST_OVER_DEFAULT_BYTES), HttpStatus.ContentTooLarge)
  })

  test('a reload that changes the bodyLimit changes what the host accepts', async () => {
    const host = await started(declareUpload(ROUTE_LIMIT_BYTES), declareUpload(RELOADED_LIMIT_BYTES))
    assert.equal(await host.send(HttpMethod.POST, UPLOAD, BODY_ABOVE_DEFAULT_BYTES), HttpStatus.OK)
    await host.reload()
    assert.equal(await host.sendRefused(UPLOAD, BODY_UNDER_RELOADED_LIMIT_BYTES), HttpStatus.ContentTooLarge)
  })

  test('the limit is not looked up for a GET', async () => {
    const host = await started(declareUpload(ROUTE_LIMIT_BYTES))
    assert.equal(await host.send(HttpMethod.GET, PLAIN, 0), HttpStatus.OK)
    assert.deepEqual(host.lookups, [])
    await host.send(HttpMethod.POST, UPLOAD, KIB)
    assert.deepEqual(host.lookups, [`${HttpMethod.POST} ${UPLOAD}`])
  })

  test('a static route without a limit is not taken over by a param route with one behind it', async () => {
    const host = await started(declareShadowed(ROUTE_LIMIT_BYTES))
    assert.equal(await host.sendRefused(USER_ME, BODY_ABOVE_DEFAULT_BYTES), HttpStatus.ContentTooLarge)
  })

  test('a static route without a limit is not taken over by a wildcard route with one behind it', async () => {
    const host = await started(declareShadowed(ROUTE_LIMIT_BYTES))
    assert.equal(await host.sendRefused(FILE_SMALL, BODY_ABOVE_DEFAULT_BYTES), HttpStatus.ContentTooLarge)
    assert.equal(await host.sendRefused(FILE_SMALL_SLASH, BODY_ABOVE_DEFAULT_BYTES), HttpStatus.ContentTooLarge)
  })

  test('the param route behind a static route still applies its own limit', async () => {
    const host = await started(declareShadowed(ROUTE_LIMIT_BYTES))
    assert.equal(await host.send(HttpMethod.POST, USER_SEVEN, BODY_ABOVE_DEFAULT_BYTES), HttpStatus.OK)
  })
})
