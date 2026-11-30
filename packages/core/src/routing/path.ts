import { CharCode } from '../support/text/char-code.ts'
import { absoluteFormSchemeOf } from '../support/http/request-target.ts'

export const ROOT_PATH = '/'
export const SEGMENT_SEPARATOR = '/'
export const WILDCARD_SEGMENT = '*'
/** The name a wildcard segment takes in `ctx.params`, a params schema and the OpenAPI document. */
export const WILDCARD_PARAM_NAME = 'wildcard'
export const PARAM_PREFIX = ':'
const QUERY_SEPARATOR = '?'

/** True when a whole segment of the pattern is the wildcard. */
export function hasWildcard(pattern: string): boolean {
  return pattern.split(SEGMENT_SEPARATOR).includes(WILDCARD_SEGMENT)
}

export function canonicalPath(path: string): string {
  const hasTrailingSlash = path.length > 1 && path.charCodeAt(path.length - 1) === CharCode.Slash
  return hasTrailingSlash ? path.slice(0, -1) : path
}

/** The path of a request target; an absolute-form target (`http://host/path`, RFC 9112 section 3.2.2) is reduced to its path. */
export function pathOf(target: string): string {
  const queryStart = target.indexOf(QUERY_SEPARATOR)
  const withoutQuery = queryStart === -1 ? target : target.slice(0, queryStart)
  return withoutQuery.charCodeAt(0) === CharCode.Slash ? withoutQuery : pathOfAbsoluteForm(withoutQuery)
}

function pathOfAbsoluteForm(target: string): string {
  const scheme = absoluteFormSchemeOf(target)
  if (scheme === undefined) return target
  const pathStart = target.indexOf(SEGMENT_SEPARATOR, scheme.length)
  return pathStart === -1 ? ROOT_PATH : target.slice(pathStart)
}

export function queryOf(target: string): string {
  const queryStart = target.indexOf(QUERY_SEPARATOR)
  return queryStart === -1 ? '' : target.slice(queryStart + 1)
}

export const targetPath = (target: string): { path: string; query: string } =>
  ({ path: pathOf(target), query: queryOf(target) })
