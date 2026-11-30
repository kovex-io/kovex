import type { Handler, TypedHandler } from '../context/ctx.ts'
import type { ControllerInput, RouteRegistrar } from '../controllers/controllers.ts'
import type { ErrorContract, ErrorContribution } from '../routing/error-contract.ts'
import type { RouteListing } from '../routing/route-table.ts'
import type { RouteMeta, RouteSpec } from '../routing/spec.ts'
import type { Logger } from '../support/logging/logger.ts'
import type { Runtime } from '../support/runtime/runtime.ts'
import type { Interceptor, Phase } from './request/pipeline.ts'
import type { Plugin } from './plugin.ts'
import type { ArtifactLookup } from './artifacts.ts'
import type { Capability } from './capabilities.ts'
import type { OpenApiInfo, OpenApiSecurityScheme, OpenApiSecuritySchemes } from '../openapi/document.ts'

export type { RouteRegistrar }

/**
 * What plugins (and other setup code) may do with an app: register routes, interceptors,
 * plugins and controllers. Starting and stopping the server is deliberately absent.
 */
export interface KovexBuilder extends RouteRegistrar {
  /** True in development: error details and stacks are exposed. */
  readonly dev: boolean
  /** The app's logger. */
  readonly log: Logger
  /** The clock, environment and standard output the app was given; plugins read these instead of `process`. */
  readonly runtime: Runtime
  /** The artifacts `kovex build` compiled for this app, if any. */
  readonly artifacts: ArtifactLookup
  /** Ask for the OpenAPI document to be built (and embedded at build time). Called by the docs plugin only when docs are enabled. */
  registerDocs(info: OpenApiInfo): void
  /** Name a way callers authenticate, for the OpenAPI document. Registering one name with a different scheme throws. */
  registerSecurityScheme(name: string, scheme: OpenApiSecurityScheme): void
  /** The security schemes registered so far, by name. */
  securitySchemes(): OpenApiSecuritySchemes
  /** Register `handler` for `method` and `pattern` (`/users/:id`, `/files/*`). `meta` is the route's spec. */
  route(method: string, pattern: string, handler: Handler, meta?: RouteMeta): this
  /** Register a GET route; with a spec, the handler's ctx and return are typed from it. */
  get(pattern: string, handler: Handler): this
  get<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  /** Register a POST route; with a spec, the handler's ctx and return are typed from it. */
  post(pattern: string, handler: Handler): this
  post<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  /** Register a PUT route; with a spec, the handler's ctx and return are typed from it. */
  put(pattern: string, handler: Handler): this
  put<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  /** Register a PATCH route; with a spec, the handler's ctx and return are typed from it. */
  patch(pattern: string, handler: Handler): this
  patch<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  /** Register a DELETE route; with a spec, the handler's ctx and return are typed from it. */
  delete(pattern: string, handler: Handler): this
  delete<const S extends RouteSpec>(pattern: string, spec: S, handler: TypedHandler<S>): this
  /** Run `listener` once when `close()` begins, before the transport closes. */
  onShutdown(listener: () => void): this
  /** Run `fn` around every request in `phase`; interceptors of one phase run in registration order. */
  intercept(phase: Phase, fn: Interceptor): this
  /** Declare that this app can enforce a feature routes may rely on. A route that needs a capability nothing provides stops the app at start-up. */
  provide(capability: Capability): this
  /** Apply a plugin once, with its config. Installing the same plugin twice throws. */
  install<C = void>(plugin: Plugin<C>, ...config: C extends void ? [config?: C] : [config: C]): this
  /** Register decorated controller classes (instantiated once) or ready-made instances. */
  controllers(items: ControllerInput[]): this
  /** Every registered route, in registration order. */
  routes(): RouteListing[]
  /** Declare an error status this plugin can answer with, so documents of the API list it. A status outside 400 to 599 throws. */
  declareError(contribution: ErrorContribution): this
  /** Who declares error statuses, and the schema and media type of the one error body. */
  errorContract(): ErrorContract
}
