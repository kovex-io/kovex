import { isDeepStrictEqual } from 'node:util'
import { registerControllers, type ControllerInput } from '../controllers/controllers.ts'
import type { Handler, TypedHandler } from '../context/ctx.ts'
import type { ReplyConverter } from '../context/reply.ts'
import { NODE_TRANSPORT_LIMITS, NODE_TRANSPORT_SETTINGS, NodeHttpTransport, type NodeTransportOptions } from '../http/node-transport.ts'
import { HTTP_TOKEN_PATTERN } from '../http/protocol.ts'
import type { BodyLimitFor, Transport, TransportFactory, RawHandler } from '../http/transport.ts'
import { RouteTable, type RouteListing } from '../routing/route-table.ts'
import type { ErrorContract, ErrorContribution } from '../routing/error-contract.ts'
import { isErrorStatus } from '../support/http/status.ts'
import { BODY_LIMIT_KEY, type RouteMeta, type RouteSpec } from '../routing/spec.ts'
import { assertParamsInPath, paramsSchemaOf } from '../routing/path-params.ts'
import { createLogger, type Logger } from '../support/logging/logger.ts'
import { systemRuntime, type Runtime } from '../support/runtime/runtime.ts'
import type { KovexBuilder } from './builder.ts'
import { buildHandler, verifiedErrorEntries, verifyFreeze, type FreezeInput } from './freeze.ts'
import { createBodyLimitFor, NO_ROUTE_LIMITS } from './request/body-limit.ts'
import { reportListening } from './listen-report.ts'
import { PHASE_SEQUENCE, type Interceptor, type InterceptorEntry, type Phase } from './request/pipeline.ts'
import type { Plugin } from './plugin.ts'
import type { Capability } from './capabilities.ts'
import type { RouteEntry } from './request/request-handler.ts'
import { GracefulShutdown } from './shutdown.ts'
import { HttpMethod } from '../support/http/http-method.ts'
import { Environment } from '../support/runtime/environment.ts'
import type { ContainerProbe } from '../support/runtime/container.ts'
import { LogEvent } from '../support/logging/log-event.ts'
import { PluginOrder } from './plugin-order.ts'
import { ServerDefaults } from '../http/defaults.ts'
import { ArtifactStore, type ArtifactLookup, type CompiledArtifacts, type ArtifactOptions } from './artifacts.ts'
import type { OpenApiInfo, OpenApiSecurityScheme, OpenApiSecuritySchemes } from '../openapi/document.ts'
import { assertResponseMode, ResponseMode } from './contract/contract-guard.ts'
import type { TSchema } from 'typebox'
import { resolveErrorBody, type ErrorBody, type ResolvedErrorBody } from '../support/errors/error-body.ts'
import type { ErrorEntry } from '../support/errors/error-entry.ts'

/**
 * The options the default transport honours. The own stack has more limits (`maxUriBytes`, `maxPipelined`); they are
 * reached through `transport`, so the default transport never accepts an option it would silently ignore.
 */
export type DefaultServerOptions = Pick<NodeTransportOptions, (typeof NODE_TRANSPORT_SETTINGS)[number]> & {
  limits?: Pick<NodeTransportOptions, (typeof NODE_TRANSPORT_LIMITS)[number]>
}

const DEFAULT_TRANSPORT_OPTIONS: ReadonlySet<string> = new Set<string>(NODE_TRANSPORT_SETTINGS)
const DEFAULT_TRANSPORT_LIMITS: ReadonlySet<string> = new Set<string>(NODE_TRANSPORT_LIMITS)
const LIMITS_KEY = 'limits'

// A JavaScript caller can pass what the type forbids; the default transport would ignore it, so it is refused here.
function assertDefaultTransportOptions(server: DefaultServerOptions | undefined): void {
  if (server === undefined) return
  for (const name of Object.keys(server)) {
    if (name === LIMITS_KEY) continue
    if (!DEFAULT_TRANSPORT_OPTIONS.has(name)) throw new TypeError(AppMessage.unsupportedServerOption(name))
  }
  for (const name of Object.keys(server.limits ?? {})) {
    if (!DEFAULT_TRANSPORT_LIMITS.has(name)) throw new TypeError(AppMessage.unsupportedServerOption(`${LIMITS_KEY}.${name}`))
  }
}

/** The options of `new Kovex(options)`. */
export interface KovexOptions<E extends TSchema = TSchema> {
  /** Exception classes mapped to statuses, for every route. A route's own `errors` are tried first. */
  errors?: readonly ErrorEntry[]
  /** The one shape of every error reply. Default: an RFC 9457 problem document with a `code`. */
  errorBody?: ErrorBody<E>
  /** Default: a logger that writes to the runtime's standard output. */
  logger?: Logger
  /** Expose error details and stacks. Opt-in: defaults to `NODE_ENV === 'development'`. */
  dev?: boolean
  /** Write one log line per request. Default: on in dev, off in production, where the line costs more throughput than it is worth. */
  logRequests?: boolean
  /** Options for the default transport (ignored when `transport` is given). */
  server?: DefaultServerOptions
  /** Replace the network layer. Default: `node:http`, with Kovex's routing and error handling on top. */
  transport?: TransportFactory
  /** Tried before the built-in converters when turning handler results into replies. */
  replyConverters?: ReplyConverter[]
  /** Install SIGTERM/SIGINT handlers that close gracefully. Default true. */
  handleSignals?: boolean
  /** Print the start-up banner when listening. Default true. */
  banner?: boolean
  /** Detects a container so a loopback bind can be warned about. Default: Docker marker file or Kubernetes variable. */
  containerProbe?: ContainerProbe
  /** Where the start-up banner is written. Default: standard output. */
  output?: (text: string) => void
  /** What to do with a reply that differs from its route's declared `response`: 'enforce' answers 500 for any difference, an undeclared property included; 'strip' removes undeclared properties and rejects nothing; 'off' sends the reply as it is. Default 'enforce'. */
  responses?: ResponseMode
  /** The clock, environment and standard output the app and its plugins read. Default: the system's. */
  runtime?: Runtime
}

// Open: configuration may change. Frozen: handler() was called, so it may not. Starting: the transport is binding.
// Listening: a socket is bound. Closed: final.
const AppState = {
  Open: 'open',
  Frozen: 'frozen',
  Starting: 'starting',
  Listening: 'listening',
  Closed: 'closed'
} as const
type AppState = (typeof AppState)[keyof typeof AppState]

const AppMessage = {
  Frozen: 'Cannot modify Kovex after handler() or listen()',
  AlreadyListening: 'Kovex is already listening',
  Closed: 'Kovex is closed; create a new app',
  conflictingSecurityScheme: (name: string): string => `Security scheme "${name}" is already registered with a different definition`,
  errorStatusOutOfRange: (status: number): string => `declareError: status ${status} is not between 400 and 599`,
  handlerRequired: (verb: string, pattern: string): string => `app.${verb}(${pattern}): a handler is required`,
  invalidBodyLimit: (method: string, pattern: string, value: unknown): string =>
    `${method} ${pattern}: bodyLimit must be a positive safe integer number of bytes, got ${String(value)}`,
  invalidMethod: (method: string): string => `Invalid HTTP method: "${method}"`,
  unknownPhase: (phase: string): string => `Unknown interceptor phase: "${phase}". Expected one of: ${PHASE_SEQUENCE.join(', ')}`,
  interceptorNotFunction: (phase: string): string => `The interceptor for phase "${phase}" is not a function`,
  pluginAlreadyInstalled: (name: string): string => `Plugin already installed: ${name}`,
  oldVerbOrder: (verb: string): string => `app.${verb}(pattern, handler, meta) was replaced by app.${verb}(pattern, spec, handler)`,
  unsupportedServerOption: (name: string): string =>
    `Kovex: server option "${name}" is not supported by the default transport; pass transport: (handler, bodyLimitFor) => new KovexHttpServer({ handler, bodyLimitFor, … })`
} as const

function assertBodyLimit(method: string, pattern: string, limit: unknown): void {
  if (limit === undefined || (typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0)) return
  throw new TypeError(AppMessage.invalidBodyLimit(method, pattern, limit))
}

/**
 * An application: register routes, plugins and controllers, then `listen()`, or pass `handler()` to a transport or `inject`.
 * Configuration is frozen by the first `handler()` or `listen()`.
 */
export class Kovex<E extends TSchema = TSchema> implements KovexBuilder {
  readonly dev: boolean
  readonly log: Logger
  readonly runtime: Runtime
  readonly #options: KovexOptions<E>
  readonly #routes = new RouteTable<RouteEntry>()
  readonly #interceptors: InterceptorEntry[] = []
  readonly #shutdownListeners: (() => void)[] = []
  readonly #plugins = new Set<string>()
  readonly #provided = new Set<Capability>()
  #transport: Transport | undefined
  #state: AppState = AppState.Open
  #handler: RawHandler | undefined
  #bodyLimitFor: BodyLimitFor = NO_ROUTE_LIMITS
  #closed: Promise<void> | undefined
  #shutdown: GracefulShutdown | undefined
  readonly #artifacts = new ArtifactStore()
  readonly #output: (text: string) => void
  #docsInfo: OpenApiInfo | undefined
  readonly #securitySchemes = new Map<string, OpenApiSecurityScheme>()
  readonly #errorBody: ResolvedErrorBody
  readonly #errorContributions: ErrorContribution[] = []

  get artifacts(): ArtifactLookup {
    return this.#artifacts
  }

  get docsInfo(): OpenApiInfo | undefined {
    return this.#docsInfo
  }

  registerDocs(info: OpenApiInfo): void {
    this.#assertOpen()
    this.#docsInfo = info
  }

  registerSecurityScheme(name: string, scheme: OpenApiSecurityScheme): void {
    this.#assertOpen()
    const existing = this.#securitySchemes.get(name)
    if (existing !== undefined && !isDeepStrictEqual(existing, scheme)) throw new Error(AppMessage.conflictingSecurityScheme(name))
    this.#securitySchemes.set(name, scheme)
  }

  securitySchemes(): OpenApiSecuritySchemes {
    return Object.fromEntries(this.#securitySchemes)
  }

  constructor(options: KovexOptions<E> = {}) {
    this.#options = options
    this.#errorBody = resolveErrorBody(options.errorBody)
    if (options.transport === undefined) assertDefaultTransportOptions(options.server)
    assertResponseMode(options.responses)
    const runtime = options.runtime ?? systemRuntime
    this.runtime = runtime
    this.#output = options.output ?? ((text) => { runtime.stdout.write(text) })
    this.dev = options.dev ?? runtime.env[Environment.Variable] === Environment.Development
    this.log = options.logger ?? createLogger({ runtime })
  }

  install<C = void>(plugin: Plugin<C>, ...config: C extends void ? [config?: C] : [config: C]): this {
    this.#assertOpen()
    if (this.#plugins.has(plugin.name)) throw new Error(AppMessage.pluginAlreadyInstalled(plugin.name))
    this.#warnOutOfOrder(plugin.name)
    this.#plugins.add(plugin.name)
    plugin.install(this, config[0] as C)
    return this
  }

  #warnOutOfOrder(name: string): void {
    for (const rule of PluginOrder) {
      if (rule.plugin === name && this.#plugins.has(rule.before)) this.log.warn(rule.warning)
    }
  }

  intercept(phase: Phase, fn: Interceptor): this {
    this.#assertOpen()
    this.#assertInterceptor(phase, fn)
    this.#interceptors.push({ phase, fn, seq: this.#interceptors.length })
    return this
  }

  #assertInterceptor(phase: string, fn: unknown): void {
    if (!PHASE_SEQUENCE.some((known) => known === phase)) throw new TypeError(AppMessage.unknownPhase(phase))
    if (typeof fn !== 'function') throw new TypeError(AppMessage.interceptorNotFunction(phase))
  }

  onShutdown(listener: () => void): this {
    if (this.#state === AppState.Closed) throw new Error(AppMessage.Closed)
    this.#shutdownListeners.push(listener)
    return this
  }

  provide(capability: Capability): this {
    this.#assertOpen()
    this.#provided.add(capability)
    return this
  }

  declareError(contribution: ErrorContribution): this {
    this.#assertOpen()
    if (!isErrorStatus(contribution.status)) throw new RangeError(AppMessage.errorStatusOutOfRange(contribution.status))
    this.#errorContributions.push(contribution)
    return this
  }

  /** Refuses what start-up refuses, so a build and a start fail with the same message. */
  errorContract(): ErrorContract {
    return this.#contractWith(verifiedErrorEntries(this.#freezeInput()))
  }

  #contractWith(appEntries: readonly ErrorEntry[]): ErrorContract {
    const { schema, contentType } = this.#errorBody
    return { appEntries, contributions: [...this.#errorContributions], body: { schema, contentType } }
  }

  route(method: string, pattern: string, handler: Handler, meta: RouteMeta = {}): this {
    this.#assertOpen()
    if (!HTTP_TOKEN_PATTERN.test(method)) throw new TypeError(AppMessage.invalidMethod(method))
    const normalised = method.toUpperCase()
    assertParamsInPath(`${normalised} ${pattern}`, paramsSchemaOf(meta), pattern)
    assertBodyLimit(normalised, pattern, meta[BODY_LIMIT_KEY])
    this.#routes.add(normalised, pattern, { handler, method: normalised, pattern, meta }, meta)
    return this
  }

  get(pattern: string, handler: Handler): this
  get<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  get(pattern: string, specOrHandler: RouteMeta | Handler, handler?: Handler): this { return this.#verb(HttpMethod.GET, pattern, specOrHandler, handler) }
  post(pattern: string, handler: Handler): this
  post<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  post(pattern: string, specOrHandler: RouteMeta | Handler, handler?: Handler): this { return this.#verb(HttpMethod.POST, pattern, specOrHandler, handler) }
  put(pattern: string, handler: Handler): this
  put<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  put(pattern: string, specOrHandler: RouteMeta | Handler, handler?: Handler): this { return this.#verb(HttpMethod.PUT, pattern, specOrHandler, handler) }
  patch(pattern: string, handler: Handler): this
  patch<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  patch(pattern: string, specOrHandler: RouteMeta | Handler, handler?: Handler): this { return this.#verb(HttpMethod.PATCH, pattern, specOrHandler, handler) }
  delete(pattern: string, handler: Handler): this
  delete<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  delete(pattern: string, specOrHandler: RouteMeta | Handler, handler?: Handler): this { return this.#verb(HttpMethod.DELETE, pattern, specOrHandler, handler) }

  // The spec comes before the handler, so the handler's ctx and return are inferred from it.
  #verb(method: HttpMethod, pattern: string, specOrHandler: RouteMeta | Handler, handler: Handler | undefined): this {
    const verb = method.toLowerCase()
    if (typeof specOrHandler !== 'function') {
      if (typeof handler !== 'function') throw new TypeError(AppMessage.handlerRequired(verb, pattern))
      return this.route(method, pattern, handler, specOrHandler)
    }
    if (handler !== undefined) throw new TypeError(AppMessage.oldVerbOrder(verb))
    return this.route(method, pattern, specOrHandler)
  }

  controllers(items: ControllerInput[]): this {
    this.#assertOpen()
    registerControllers(this, items)
    return this
  }

  routes(): RouteListing[] {
    return this.#routes.list()
  }

  /** True while a socket is bound. */
  get started(): boolean {
    return this.#state === AppState.Listening
  }

  /** Use what `kovex build` compiled for this app: the validation fast paths and the OpenAPI document. */
  useArtifacts(artifacts: CompiledArtifacts, options: ArtifactOptions = {}): this {
    this.#assertOpen()
    this.#artifacts.use(artifacts, options)
    return this
  }

  #buildHandler(): RawHandler {
    if (this.#state === AppState.Closed) throw new Error(AppMessage.Closed)
    this.#handler ??= this.#freeze()
    return this.#handler
  }

  #freeze(): RawHandler {
    const input = this.#freezeInput()
    const appEntries = verifyFreeze(input)
    this.#bodyLimitFor = createBodyLimitFor(this.#routes)
    if (this.#state === AppState.Open) this.#state = AppState.Frozen
    return buildHandler(input, appEntries)
  }

  #freezeInput(): FreezeInput {
    return {
      routes: this.#routes,
      interceptors: this.#interceptors,
      options: this.#options,
      provided: this.#provided,
      artifacts: this.#artifacts,
      log: this.log,
      dev: this.dev,
      runtime: this.runtime,
      errorBody: this.#errorBody,
      contract: (appEntries) => this.#contractWith(appEntries),
    }
  }

  /**
   * The request handler, without binding a socket. The first call freezes the configuration; later calls return the same
   * function, and `listen()` may follow.
   */
  handler(): RawHandler {
    return this.#buildHandler()
  }

  /** The body limit of the route a request would reach; what a transport passes as its second argument. */
  bodyLimitFor(): BodyLimitFor {
    this.#buildHandler()
    return this.#bodyLimitFor
  }

  /** Freeze the configuration, bind `port` on `host` and serve. Resolves with the address bound (port 0 picks a free one). */
  async listen(port: number, host: string = ServerDefaults.host): Promise<{ port: number; host: string }> {
    if (this.#state === AppState.Listening || this.#state === AppState.Starting) throw new Error(AppMessage.AlreadyListening)
    const transport = this.#createTransport(this.#buildHandler())
    const addr = await this.#bind(transport, port, host)
    this.#transport = transport
    this.#state = AppState.Listening
    this.#reportListening(addr)
    if (this.#options.handleSignals !== false) {
      this.#shutdown = new GracefulShutdown({ close: () => this.close(), log: this.log })
      this.#shutdown.start()
    }
    return { port: addr.port, host: addr.address }
  }

  #reportListening(addr: { port: number; address: string }): void {
    reportListening({
      address: addr.address,
      port: addr.port,
      dev: this.dev,
      banner: this.#options.banner !== false,
      runtime: this.runtime,
      log: this.log,
      output: this.#output,
      containerProbe: this.#options.containerProbe,
    })
  }

  // close() may run while the transport is still binding; it has no transport to close yet, so this closes it instead.
  async #bind(transport: Transport, port: number, host: string): Promise<{ port: number; address: string }> {
    this.#state = AppState.Starting
    try {
      const addr = await transport.listen(port, host)
      if (this.#state === AppState.Starting) return addr
    } catch (error: unknown) {
      if (this.#state === AppState.Starting) this.#state = AppState.Frozen
      throw error
    }
    await transport.close()
    throw new Error(AppMessage.Closed)
  }

  /** Stop accepting connections, let in-flight requests finish, close idle sockets. Idempotent. */
  close(): Promise<void> {
    this.#closed ??= (async () => {
      this.#state = AppState.Closed
      this.#runShutdownListeners()
      this.#shutdown?.stop()
      await this.#transport?.close()
    })()
    return this.#closed
  }

  #runShutdownListeners(): void {
    for (const listener of this.#shutdownListeners) {
      try {
        listener()
      } catch (err) {
        this.log.error(LogEvent.ShutdownListenerFailed, { err })
      }
    }
  }

  #createTransport(handler: RawHandler): Transport {
    return (this.#options.transport ?? this.#defaultTransport)(handler, this.#bodyLimitFor)
  }

  readonly #defaultTransport: TransportFactory = (handler, bodyLimitFor) =>
    new NodeHttpTransport(handler, {
      ...this.#options.server,
      ...this.#options.server?.limits,
      bodyLimitFor,
      onError: (err) => {
        this.log.error(LogEvent.HandlerFailed, { err })
        this.#options.server?.onError?.(err)
      }
    })

  #assertOpen(): void {
    if (this.#state === AppState.Closed) throw new Error(AppMessage.Closed)
    if (this.#state !== AppState.Open) throw new Error(AppMessage.Frozen)
  }
}
