import { HttpMethod, withImplicitHead } from '../support/http/http-method.ts'
import { CharCode } from '../support/text/char-code.ts'
import { canonicalPath, PARAM_PREFIX, ROOT_PATH, SEGMENT_SEPARATOR, WILDCARD_PARAM_NAME, WILDCARD_SEGMENT } from './path.ts'
import { RouteOutcome } from './route-outcome.ts'

/** Null-prototype map of decoded path parameters. */
export type Params = Record<string, string>

export type RouteMatch<T> =
  | { kind: typeof RouteOutcome.Found; value: T; params: Params }
  | { kind: typeof RouteOutcome.MethodNotAllowed; allow: string[] }
  | { kind: typeof RouteOutcome.NotFound }

class Node<T> {
  statics: Map<string, Node<T>> | null = null
  param: Node<T> | null = null
  paramName = ''
  /** Handlers registered with a trailing `*` at this node. */
  wildcard: Map<string, T> | null = null
  /** Handlers whose pattern ends exactly at this node. */
  handlers: Map<string, T> | null = null
}

const RouterMessage = {
  mustStartWithSlash: (pattern: string): string => `Route must start with "/": ${pattern}`,
  wildcardNotLast: (pattern: string): string => `Wildcard must be the last segment: ${pattern}`,
  duplicateRoute: (method: string, pattern: string): string => `Duplicate route: ${method} ${pattern}`,
  emptyParamName: (pattern: string): string => `Empty param name: ${pattern}`,
  invalidParamName: (name: string, pattern: string): string =>
    `Invalid param name "${PARAM_PREFIX}${name}" in ${pattern}: a param is a whole segment named with letters, digits and "_". Constraints, optional params and several params in one segment are not supported.`,
  colonInSegment: (segment: string, pattern: string): string =>
    `"${PARAM_PREFIX}" inside the segment "${segment}" of ${pattern}: a param must be a whole segment.`,
  conflictingParamNames: (existing: string, added: string, pattern: string): string =>
    `Conflicting param names "${PARAM_PREFIX}${existing}" and "${PARAM_PREFIX}${added}": ${pattern}`,
  paramNamedAsWildcard: (pattern: string): string =>
    `Param "${PARAM_PREFIX}${WILDCARD_PARAM_NAME}" and the wildcard share the key "${WILDCARD_PARAM_NAME}": ${pattern}`
} as const

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/
const isParamSegment = (segment: string): boolean => segment.startsWith(PARAM_PREFIX)

const nullParams = (): Params => Object.create(null)

/** A wildcard ends its pattern, and no param in the pattern may share its key. */
function assertWildcardSegment(segs: readonly string[], i: number, pattern: string): void {
  if (i !== segs.length - 1) throw new Error(RouterMessage.wildcardNotLast(pattern))
  if (segs.includes(PARAM_PREFIX + WILDCARD_PARAM_NAME)) throw new Error(RouterMessage.paramNamedAsWildcard(pattern))
}

/**
 * Segment trie. Matching runs on the raw (still percent-encoded) path so an
 * encoded slash never splits a segment; captured values are decoded afterwards.
 * Priority per segment: static > param > wildcard, with backtracking.
 */
export class Router<T> {
  readonly #root = new Node<T>()
  /** Fast path for fully static patterns: path -> (method -> value). */
  readonly #static = new Map<string, Map<string, T>>()

  add(method: string, pattern: string, value: T): void {
    const normalized = canonicalPattern(pattern)
    const route: Registration<T> = { method: method.toUpperCase(), pattern, value }
    const segs = segmentsOf(normalized)
    assertSegments(segs, pattern)
    let node = this.#root
    let isStatic = true
    for (const seg of segs) {
      if (seg === WILDCARD_SEGMENT) {
        register((node.wildcard ??= new Map()), route)
        return
      }
      const isParam = isParamSegment(seg)
      if (isParam) isStatic = false
      node = isParam ? paramChild(node, seg.slice(PARAM_PREFIX.length), pattern) : staticChild(node, seg)
    }
    const handlers = (node.handlers ??= new Map<string, T>())
    register(handlers, route)
    if (isStatic) this.#static.set(normalized, handlers)
  }

  find(method: string, rawPath: string): RouteMatch<T> {
    if (rawPath.charCodeAt(0) !== CharCode.Slash) return { kind: RouteOutcome.NotFound }
    const path = canonicalPath(rawPath)
    const fast = this.#static.get(path)
    const value = fast === undefined ? undefined : pick(fast, method)
    if (value !== undefined) return { kind: RouteOutcome.Found, value, params: nullParams() }
    return this.#search({ segs: segmentsOf(path), method, captured: [], allow: fast ?? null })
  }

  #search(search: Search<T>): RouteMatch<T> {
    try {
      const value = this.#match(this.#root, 0, search)
      if (value !== undefined) return { kind: RouteOutcome.Found, value, params: paramsOf(search) }
    } catch {
      return { kind: RouteOutcome.NotFound } // only decodeURIComponent throws here; an undecodable path names no route
    }
    if (search.allow !== null) return { kind: RouteOutcome.MethodNotAllowed, allow: [...withImplicitHead(search.allow.keys())].sort() }
    return { kind: RouteOutcome.NotFound }
  }

  #match(node: Node<T>, i: number, search: Search<T>): T | undefined {
    const seg = search.segs[i]
    if (seg === undefined) return endOf(node, search)
    if (seg !== '') {
      const value = this.#descend(node, seg, i, search)
      if (value !== undefined) return value
    }
    return node.wildcard === null ? undefined : restOf(node.wildcard, i, search)
  }

  /** Static child first, then the param child; a param that leads nowhere is taken back. */
  #descend(node: Node<T>, seg: string, i: number, search: Search<T>): T | undefined {
    const next = node.statics?.get(seg)
    if (next !== undefined) {
      const value = this.#match(next, i + 1, search)
      if (value !== undefined) return value
    }
    if (node.param === null) return undefined
    search.captured.push({ name: node.paramName, value: decodeURIComponent(seg) })
    const value = this.#match(node.param, i + 1, search)
    if (value === undefined) search.captured.pop()
    return value
  }
}

interface Registration<T> {
  readonly method: string
  readonly pattern: string
  readonly value: T
}

interface Capture {
  readonly name: string
  readonly value: string
}

/**
 * One lookup in progress: what is searched for, the params captured so far on the path being tried (a branch that
 * leads nowhere takes its capture back, so a result never carries a key from it), and the methods seen at the path.
 */
interface Search<T> {
  readonly segs: readonly string[]
  readonly method: string
  readonly captured: Capture[]
  allow: Map<string, T> | null
}

export function canonicalPattern(pattern: string): string {
  if (pattern.charCodeAt(0) !== CharCode.Slash) throw new Error(RouterMessage.mustStartWithSlash(pattern))
  return canonicalPath(pattern)
}

function segmentsOf(path: string): string[] {
  return path === ROOT_PATH ? [] : path.slice(1).split(SEGMENT_SEPARATOR)
}

function register<T>(handlers: Map<string, T>, route: Registration<T>): void {
  if (handlers.has(route.method)) throw new Error(RouterMessage.duplicateRoute(route.method, route.pattern))
  handlers.set(route.method, route.value)
}

function staticChild<T>(node: Node<T>, seg: string): Node<T> {
  node.statics ??= new Map()
  let next = node.statics.get(seg)
  if (next === undefined) { next = new Node(); node.statics.set(seg, next) }
  return next
}

/** Checks every segment of a pattern before the trie is touched, so a refused pattern leaves nothing behind. */
function assertSegments(segs: readonly string[], pattern: string): void {
  for (const [i, seg] of segs.entries()) {
    if (seg === WILDCARD_SEGMENT) assertWildcardSegment(segs, i, pattern)
    else if (isParamSegment(seg)) assertParamName(seg, pattern)
    else assertStaticSegment(seg, pattern)
  }
}

function assertParamName(segment: string, pattern: string): void {
  const name = segment.slice(PARAM_PREFIX.length)
  if (name === '') throw new Error(RouterMessage.emptyParamName(pattern))
  if (!PARAM_NAME.test(name)) throw new Error(RouterMessage.invalidParamName(name, pattern))
}

function assertStaticSegment(segment: string, pattern: string): void {
  if (segment.includes(PARAM_PREFIX)) throw new Error(RouterMessage.colonInSegment(segment, pattern))
}

function paramChild<T>(node: Node<T>, name: string, pattern: string): Node<T> {
  if (node.param === null) { node.param = new Node(); node.paramName = name }
  else if (node.paramName !== name) throw new Error(RouterMessage.conflictingParamNames(node.paramName, name, pattern))
  return node.param
}

function endOf<T>(node: Node<T>, search: Search<T>): T | undefined {
  if (node.handlers === null) return undefined
  const value = pick(node.handlers, search.method)
  if (value === undefined) search.allow ??= node.handlers
  return value
}

function restOf<T>(wildcard: Map<string, T>, i: number, search: Search<T>): T | undefined {
  const value = pick(wildcard, search.method)
  if (value === undefined) { search.allow ??= wildcard; return undefined }
  search.captured.push({ name: WILDCARD_PARAM_NAME, value: search.segs.slice(i).map((seg) => decodeURIComponent(seg)).join(SEGMENT_SEPARATOR) })
  return value
}

function paramsOf<T>(search: Search<T>): Params {
  const params = nullParams()
  for (const { name, value } of search.captured) params[name] = value
  return params
}

function pick<T>(map: Map<string, T>, method: string): T | undefined {
  return map.get(method) ?? (method === HttpMethod.HEAD ? map.get(HttpMethod.GET) : undefined)
}
