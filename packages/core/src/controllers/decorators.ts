import './metadata.ts' // must run before any decorator so context.metadata exists
import type { Ctx, HandlerResult } from '../context/ctx.ts'
import type { BodyOf, ParamsOf, QueryOf, RouteSpec } from '../routing/spec.ts'
import { HttpMethod } from '../support/http/http-method.ts'
import { ROOT_PATH } from '../routing/path.ts'

export interface RouteDef {
  method: string
  path: string
  name: string
  spec: RouteSpec
}

export interface ControllerMeta {
  controller: boolean
  // The class name as the decorator saw it. Labels use it, so a minifier cannot change them.
  name: string
  prefix: string
  routes: RouteDef[]
}

/** Key under `context.metadata`; a symbol so it can never collide with user metadata. */
export const CONTROLLER: unique symbol = Symbol('kovex.controller')

/**
 * A subclass's metadata object inherits from its parent's through the prototype chain, so
 * reading CONTROLLER may return the parent's record. Copy it on first write.
 */
function ownMeta(metadata: DecoratorMetadataObject): ControllerMeta {
  if (Object.hasOwn(metadata, CONTROLLER)) return metadata[CONTROLLER] as ControllerMeta
  const parent = metadata[CONTROLLER] as ControllerMeta | undefined
  const own: ControllerMeta = {
    controller: parent?.controller ?? false,
    name: parent?.name ?? '',
    prefix: parent?.prefix ?? '',
    routes: parent ? [...parent.routes] : []
  }
  metadata[CONTROLLER] = own
  return own
}

const DecoratorMessage = {
  controllerPrefix: (prefix: string): string => `Controller prefix must be empty or start with "/": ${prefix}`,
  routePath: (path: string): string => `Route path must start with "/": ${path}`,
  routeMethod: (name: string | symbol): string => `Routes must be public instance methods: ${String(name)}`
} as const

export function getControllerMeta(cls: object): ControllerMeta | undefined {
  const metadata = (cls as { [Symbol.metadata]?: DecoratorMetadataObject | null })[Symbol.metadata]
  return metadata?.[CONTROLLER] as ControllerMeta | undefined
}

/** Marks a class as a controller whose routes sit under `prefix` (empty, or starting with "/"). Register it with `app.controllers`. */
export function Controller(prefix = ''): (target: abstract new (...args: any[]) => object, context: ClassDecoratorContext) => void {
  if (prefix !== '' && !prefix.startsWith(ROOT_PATH)) {
    throw new Error(DecoratorMessage.controllerPrefix(prefix))
  }
  return (_target, context) => {
    const meta = ownMeta(context.metadata)
    meta.controller = true
    meta.name = context.name ?? ''
    meta.prefix = prefix
  }
}

const MISMATCH = 'The handler ctx or return type does not match the route spec' as const

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false

type CtxFits<A extends readonly unknown[], S extends RouteSpec> =
  A extends [] ? true
    : A[0] extends { params: infer P; query: infer Q; body: infer B }
      ? Same<[P, Q, B], [ParamsOf<S>, QueryOf<S>, BodyOf<S>]> : false

type ReturnFits<R, S extends RouteSpec> = [Awaited<R>] extends [HandlerResult<S>] ? true : false

/**
 * True when the method takes no ctx, or its `Ctx<...>` params, query and body types equal what the spec yields,
 * and what it returns is what the spec declares for a plain return, or a Reply.
 */
type HandlerFits<M, S extends RouteSpec> =
  M extends (this: any, ...args: infer A) => infer R ? (CtxFits<A, S> extends true ? ReturnFits<R, S> : false) : false

/** Names decorated by each class itself (as opposed to routes copied from a parent). */
const ownNames = new WeakMap<ControllerMeta, Set<string>>()

/** The first decoration of a name in a class replaces the routes it inherited under that name. */
function dropInheritedRoutes(meta: ControllerMeta, name: string): void {
  let names = ownNames.get(meta)
  if (!names) ownNames.set(meta, (names = new Set()))
  if (names.has(name)) return
  names.add(name)
  meta.routes = meta.routes.filter((r) => r.name !== name)
}

function verb(method: HttpMethod) {
  return <S extends RouteSpec = RouteSpec>(path: string, spec?: S) => {
    if (!path.startsWith(ROOT_PATH)) throw new Error(DecoratorMessage.routePath(path))
    // A return type that is not assignable to `void | M` makes the compiler reject the decoration.
    return <This, M extends (this: This, ctx: Ctx<S>) => unknown>(
      _value: M, context: ClassMethodDecoratorContext<This>
    ): HandlerFits<M, S> extends true ? void : typeof MISMATCH => {
      if (context.static || context.private || typeof context.name !== 'string') {
        throw new Error(DecoratorMessage.routeMethod(context.name))
      }
      const meta = ownMeta(context.metadata)
      dropInheritedRoutes(meta, context.name)
      meta.routes.push({ method, path, name: context.name, spec: spec ?? {} })
      return undefined as never
    }
  }
}

/** Routes GET `path` (under the controller's prefix) to a public method; the method's ctx and return must match `spec`. */
export const Get = verb(HttpMethod.GET)
/** Routes POST `path` (under the controller's prefix) to a public method; the method's ctx and return must match `spec`. */
export const Post = verb(HttpMethod.POST)
/** Routes PUT `path` (under the controller's prefix) to a public method; the method's ctx and return must match `spec`. */
export const Put = verb(HttpMethod.PUT)
/** Routes PATCH `path` (under the controller's prefix) to a public method; the method's ctx and return must match `spec`. */
export const Patch = verb(HttpMethod.PATCH)
/** Routes DELETE `path` (under the controller's prefix) to a public method; the method's ctx and return must match `spec`. */
export const Delete = verb(HttpMethod.DELETE)
