import { pathToFileURL } from 'node:url'
import { HttpStatus, type BodyLimitFor, type RouteListing, type TransportFactory, type RawHandler } from '@kovex/core'
import { toError } from '../errors.ts'
import type { Clock } from './ports.ts'
import type { Reporter } from './reporter.ts'

interface KovexAppLike {
  routes(): readonly RouteListing[]
  handler(): RawHandler
  bodyLimitFor(): BodyLimitFor
  close(): Promise<void>
}

export interface LoadedApp {
  app: KovexAppLike
  handler(): RawHandler
}

const APP_METHODS = ['routes', 'handler', 'bodyLimitFor', 'close'] as const

function isKovexApp(value: unknown): value is KovexAppLike {
  if (typeof value !== 'object' || value === null) return false
  return APP_METHODS.every((name) => typeof Reflect.get(value, name) === 'function')
}

// A wrong entry fails the same way on every retry, so the caller treats it as a usage error.
export class InvalidEntryError extends Error {}

const MODULE_NOT_FOUND_CODE = 'ERR_MODULE_NOT_FOUND'

// Node names the module it could not find in `url`. Only the entry itself counts: a missing import inside it is
// fixed by editing a file, and the supervisor retries after that.
function isMissingEntry(error: unknown, entry: string): boolean {
  if (!(error instanceof Error) || !('code' in error) || error.code !== MODULE_NOT_FOUND_CODE) return false
  if (!('url' in error) || typeof error.url !== 'string') return false
  return new URL(error.url).pathname === pathToFileURL(entry).pathname
}

function importFailure(error: unknown, entry: string): Error {
  if (isMissingEntry(error, entry)) return new InvalidEntryError(`Entry ${entry} cannot be found`, { cause: error })
  return toError(error)
}

export async function importKovexApp(entry: string): Promise<LoadedApp> {
  const mod: unknown = await import(pathToFileURL(entry).href).catch((error: unknown) => {
    throw importFailure(error, entry)
  })
  const app = typeof mod === 'object' && mod !== null && 'default' in mod ? mod.default : undefined
  if (!isKovexApp(app)) throw new InvalidEntryError(HostMessage.invalidEntry(entry))
  return { app, handler: () => app.handler() }
}

export interface LoadAppFn {
  (entry: string): Promise<LoadedApp>
}

export interface ReloadResultSwapped {
  kind: 'swapped'
  routes: number
  ms: number
}

export interface ReloadResultKeptPrevious {
  kind: 'kept-previous'
  error: Error
  ms: number
}

export type ReloadResult = ReloadResultSwapped | ReloadResultKeptPrevious

export interface DevHostOptions {
  entry: string
  transport: TransportFactory
  reporter: Reporter
  clock: Clock
  loadApp: LoadAppFn
}

const HostMessage = {
  alreadyStarted: 'DevHost already started',
  notStarted: 'DevHost not started',
  invalidEntry: (entry: string): string => `Entry ${entry} does not export a Kovex app as its default export`
} as const

// Answers until the first app is loaded; start() loads before it listens, so no request reaches it in practice.
const notReady: RawHandler = (_req, res) => res.send(HttpStatus.ServiceUnavailable)

interface Closable {
  close(): Promise<void>
}

const NO_ROUTE_LIMITS: BodyLimitFor = () => undefined

const NOTHING_TO_CLOSE: Closable = { close: async () => undefined }

export class DevHost {
  readonly #options: DevHostOptions
  #transport: Closable = NOTHING_TO_CLOSE
  #app: Closable = NOTHING_TO_CLOSE
  #handler: RawHandler = notReady
  #bodyLimitFor: BodyLimitFor = NO_ROUTE_LIMITS
  #started = false

  constructor(options: DevHostOptions) {
    this.#options = options
  }

  async start(port: number, host: string): Promise<void> {
    if (this.#started) throw new Error(HostMessage.alreadyStarted)
    const startedAt = this.#options.clock.now()
    await this.#load()
    const transport = this.#options.transport((req, res) => this.#handler(req, res), (method, target) => this.#bodyLimitFor(method, target))
    const address = await transport.listen(port, host)
    this.#transport = transport
    this.#started = true
    this.#options.reporter.ready(host, address.port, this.#elapsedSince(startedAt))
  }

  async reload(): Promise<ReloadResult> {
    if (!this.#started) throw new Error(HostMessage.notStarted)
    const startedAt = this.#options.clock.now()
    const previous = this.#app
    try {
      const routes = await this.#load()
      await this.#closeReplaced(previous)
      const ms = this.#elapsedSince(startedAt)
      this.#options.reporter.reloaded(routes, ms)
      return { kind: 'swapped', routes, ms }
    } catch (cause: unknown) {
      const error = toError(cause)
      this.#options.reporter.failed(error)
      return { kind: 'kept-previous', error, ms: this.#elapsedSince(startedAt) }
    }
  }

  async close(): Promise<void> {
    await this.#transport.close()
    this.#started = false
  }

  // Loads the entry and serves it; a load that throws leaves the current app in place.
  async #load(): Promise<number> {
    const { app, handler } = await this.#options.loadApp(this.#options.entry)
    const routes = app.routes()
    this.#handler = handler()
    this.#bodyLimitFor = app.bodyLimitFor()
    this.#app = app
    return routes.length
  }

  // The new app already serves, so a close hook that fails is reported and the swap stands.
  async #closeReplaced(previous: Closable): Promise<void> {
    await previous.close().catch((cause: unknown) => this.#options.reporter.failed(toError(cause)))
  }

  #elapsedSince(startedAt: number): number {
    return this.#options.clock.now() - startedAt
  }
}
