import type { Handler } from '../context/ctx.ts'
import type { RouteMeta } from '../routing/spec.ts'
import { getControllerMeta, type ControllerMeta, type RouteDef } from './decorators.ts'
import { ROOT_PATH, SEGMENT_SEPARATOR } from '../routing/path.ts'

/** A decorated class (instantiated once with no arguments) or an already-built instance. */
export type ControllerInput = (new () => object) | object

const withoutTrailingSlash = (prefix: string): string =>
  prefix.endsWith(SEGMENT_SEPARATOR) ? prefix.slice(0, -1) : prefix

/** Join a controller prefix and route path: always a leading "/", no "//", no trailing "/" except root. */
export function joinPaths(prefix: string, path: string): string {
  const base = withoutTrailingSlash(prefix)
  const full = base + (path === ROOT_PATH ? '' : path)
  return full === '' ? ROOT_PATH : full
}

/** The only thing controller registration needs from an app (Kovex satisfies it structurally). */
export interface RouteRegistrar {
  route(method: string, pattern: string, handler: Handler, meta?: RouteMeta): unknown
}

const ControllerMessage = {
  notDecorated: (className: string): string => `${className} is not decorated with @Controller`,
  constructorParameters: (controller: string): string =>
    `${controller} has constructor parameters; pass an instance instead of the class`,
  notAMethod: (label: string): string => `${label} is not a method`,
  routeFailed: (label: string, reason: string): string => `${label}: ${reason}`
} as const

interface BoundController {
  instance: Record<string, unknown>
  meta: ControllerMeta
}

function bind(item: ControllerInput): BoundController {
  const isClass = typeof item === 'function'
  const cls = (isClass ? item : item.constructor) as { name: string; length: number }
  const meta = getControllerMeta(cls)
  if (!meta?.controller) throw new Error(ControllerMessage.notDecorated(cls.name))
  if (isClass && cls.length > 0) throw new Error(ControllerMessage.constructorParameters(meta.name))
  const instance = isClass ? new (item as new () => object)() : item
  return { instance: instance as Record<string, unknown>, meta }
}

function registerRoute(app: RouteRegistrar, { instance, meta }: BoundController, def: RouteDef): void {
  const label = `${meta.name}.${def.name}`
  const fn = instance[def.name]
  if (typeof fn !== 'function') throw new Error(ControllerMessage.notAMethod(label))
  const pattern = joinPaths(meta.prefix, def.path)
  const routeMeta = { ...def.spec, operationId: def.spec.operationId ?? label, controller: meta.name }
  try {
    app.route(def.method, pattern, (ctx) => fn.call(instance, ctx), routeMeta)
  } catch (err) {
    throw new Error(ControllerMessage.routeFailed(label, err instanceof Error ? err.message : String(err)), { cause: err })
  }
}

export function registerControllers(app: RouteRegistrar, items: ControllerInput[]): void {
  for (const item of items) {
    const controller = bind(item)
    for (const def of controller.meta.routes) registerRoute(app, controller, def)
  }
}
