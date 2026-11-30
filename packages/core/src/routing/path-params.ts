import { IsObject, IsSchema, type TSchema } from 'typebox'
import { hasWildcard, PARAM_PREFIX, SEGMENT_SEPARATOR, WILDCARD_PARAM_NAME } from './path.ts'
import type { RouteMeta } from './spec.ts'

const ParamsKey = 'params'
const NO_PARAMETERS = 'none'
const PARAMETER_LIST_SEPARATOR = ', '

export const PathParamMessage = {
  undeclaredParam: (label: string, key: string, pattern: string, accepted: readonly string[]): string =>
    `${label}: params schema declares "${key}", which is not a parameter of ${pattern} (parameters: ${accepted.join(PARAMETER_LIST_SEPARATOR) || NO_PARAMETERS})`
} as const

/** Names of the `:param` segments in a route pattern, in path order. */
export function pathParamNames(pattern: string): string[] {
  return pattern
    .split(SEGMENT_SEPARATOR)
    .filter((segment) => segment.startsWith(PARAM_PREFIX))
    .map((segment) => segment.slice(PARAM_PREFIX.length))
}

/** The keys a params schema may use for a route: its `:name` parameters, and `wildcard` when it has one. */
export function paramKeysOf(pattern: string): string[] {
  const names = pathParamNames(pattern)
  return hasWildcard(pattern) ? [...names, WILDCARD_PARAM_NAME] : names
}

/** The params schema a route declares, or undefined when it declares none. */
export function paramsSchemaOf(meta: RouteMeta): TSchema | undefined {
  const schema = meta[ParamsKey]
  return IsSchema(schema) ? schema : undefined
}

const declaredParamNames = (paramsSchema: TSchema | undefined): string[] =>
  IsObject(paramsSchema) ? Object.keys(paramsSchema.properties) : []

/** Refuses a params schema that names a key the route has no parameter for. */
export function assertParamsInPath(label: string, paramsSchema: TSchema | undefined, pattern: string): void {
  const accepted = paramKeysOf(pattern)
  for (const key of declaredParamNames(paramsSchema)) {
    if (!accepted.includes(key)) throw new Error(PathParamMessage.undeclaredParam(label, key, pattern, accepted))
  }
}
