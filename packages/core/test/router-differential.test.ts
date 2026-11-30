import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Router, type RouteMatch } from '../src/routing/router.ts'

type Handlers = Map<string, string>

class OracleNode {
  statics: Map<string, OracleNode> | null = null
  param: OracleNode | null = null
  paramName = ''
  wildcard: Handlers | null = null
  handlers: Handlers | null = null
}

interface OracleSearch {
  segs: string[]
  method: string
  params: Record<string, string>
  allow: Handlers | null
}

/** A faithful copy of an earlier router, with helpers inlined, so changes to src cannot change the oracle. */
class OracleRouter {
  readonly #root = new OracleNode()
  readonly #static = new Map<string, Handlers>()

  add(method: string, pattern: string, value: string): void {
    const normalized = canonical(pattern)
    const segs = segmentsOf(normalized)
    let node = this.#root
    let isStatic = true
    for (const seg of segs) {
      if (seg === '*') {
        ;(node.wildcard ??= new Map()).set(method.toUpperCase(), value)
        return
      }
      if (seg.startsWith(':')) {
        isStatic = false
        if (node.param === null) { node.param = new OracleNode(); node.paramName = seg.slice(1) }
        node = node.param
      } else {
        node.statics ??= new Map()
        let next = node.statics.get(seg)
        if (next === undefined) { next = new OracleNode(); node.statics.set(seg, next) }
        node = next
      }
    }
    const handlers = (node.handlers ??= new Map())
    handlers.set(method.toUpperCase(), value)
    if (isStatic) this.#static.set(normalized, handlers)
  }

  find(method: string, rawPath: string): RouteMatch<string> {
    if (rawPath.charCodeAt(0) !== 47) return { kind: 'not-found' }
    const path = canonical(rawPath)
    const fast = this.#static.get(path)
    const value = fast === undefined ? undefined : pick(fast, method)
    if (value !== undefined) return { kind: 'found', value, params: Object.create(null) }
    const search: OracleSearch = { segs: segmentsOf(path), method, params: Object.create(null), allow: fast ?? null }
    try {
      const found = this.#match(this.#root, 0, search)
      if (found !== undefined) return { kind: 'found', value: found, params: search.params }
    } catch {
      return { kind: 'not-found' }
    }
    if (search.allow !== null) return { kind: 'method-not-allowed', allow: allowList(search.allow) }
    return { kind: 'not-found' }
  }

  #match(node: OracleNode, i: number, search: OracleSearch): string | undefined {
    const seg = search.segs[i]
    if (seg === undefined) {
      if (node.handlers === null) return undefined
      const value = pick(node.handlers, search.method)
      if (value === undefined) search.allow ??= node.handlers
      return value
    }
    if (seg !== '') {
      const value = this.#descend(node, seg, i, search)
      if (value !== undefined) return value
    }
    if (node.wildcard === null) return undefined
    const value = pick(node.wildcard, search.method)
    if (value === undefined) { search.allow ??= node.wildcard; return undefined }
    search.params['wildcard'] = search.segs.slice(i).map((s) => decodeURIComponent(s)).join('/')
    return value
  }

  #descend(node: OracleNode, seg: string, i: number, search: OracleSearch): string | undefined {
    const next = node.statics?.get(seg)
    if (next !== undefined) {
      const value = this.#match(next, i + 1, search)
      if (value !== undefined) return value
    }
    if (node.param === null) return undefined
    search.params[node.paramName] = decodeURIComponent(seg)
    const value = this.#match(node.param, i + 1, search)
    if (value === undefined) delete search.params[node.paramName]
    return value
  }
}

const canonical = (path: string): string => (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path)
const segmentsOf = (path: string): string[] => (path === '/' ? [] : path.slice(1).split('/'))

function pick(map: Handlers, method: string): string | undefined {
  return map.get(method) ?? (method === 'HEAD' ? map.get('GET') : undefined)
}

function allowList(map: Handlers): string[] {
  const methods = new Set(map.keys())
  if (methods.has('GET')) methods.add('HEAD')
  return [...methods].sort()
}

type Route = readonly [method: string, pattern: string]

const ROUTE_SETS = {
  existingRouterTests: [
    ['GET', '/users'], ['GET', '/files/:name'], ['GET', '/x/:v'], ['GET', '/a/me'], ['GET', '/a/:id'], ['GET', '/a/*']
  ],
  rootAndTrailingSlash: [['GET', '/'], ['POST', '/'], ['GET', '/users/'], ['POST', '/users'], ['GET', '/a/b/c']],
  staticVersusParam: [
    ['GET', '/u/me'], ['GET', '/u/:id'], ['GET', '/u/me/posts'], ['GET', '/u/:id/posts'], ['POST', '/u/:id/posts'], ['GET', '/u/:id/x/:k']
  ],
  backtrackedParam: [
    ['GET', '/a/:id/b'], ['GET', '/a/c/d'], ['GET', '/a/:id/e/:y'], ['GET', '/p/:x/q/:y/r'], ['GET', '/p/*'], ['GET', '/w/:x/*'], ['GET', '/w/z/end']
  ],
  wildcards: [['GET', '/files/*'], ['POST', '/files/up'], ['GET', '/*'], ['PUT', '/s/:id/*'], ['DELETE', '/s/:id']],
  methods: [['GET', '/m'], ['POST', '/m'], ['PUT', '/m/:id'], ['DELETE', '/m/:id'], ['PATCH', '/only/*'], ['HEAD', '/h'], ['GET', '/g/:id']]
} satisfies Record<string, readonly Route[]>

/** Route sets from router.test.ts whose param names clash with the sets above, so each runs on its own router. */
const STANDALONE_SETS = {
  paramNamedLikeWildcard: [['GET', '/:wildcard/x']],
  staticBeatsParamThenBacktracks: [['GET', '/a/b/c'], ['GET', '/a/:x/d']],
  colonInPath: [['GET', '/t/:v']],
  rootLevelParam: [['GET', '/:id/x']],
  protoValue: [['GET', '/p/:k']]
} satisfies Record<string, readonly Route[]>

const PATHS: readonly string[] = [
  '', 'x', '/', '//', '///', '/users', '/users/', '/users//', '/users/1', '/files', '/files/', '/files/abc', '/files/a%2Fb', '/files/%E4%BD%A0',
  '/files/%', '/files/%E0%A4%A', '/files/%zz', '/files/a%20b/c%2Fd', '/files/a/b/c', '/files//x', '/x/%E0%A4%A', '/x/%41', '/x/%25', '/x/100%',
  '/a', '/a/', '/a/me', '/a/42', '/a/x/y', '/a/%6De', '/a/%', '/a/c/d', '/a/c/b', '/a/c/e/1', '/a/c/e', '/a//b', '/a/q/e/z', '/a/q/b/extra',
  '/u/me', '/u/me/', '/u/me/posts', '/u/7', '/u/7/posts', '/u/7/x/9', '/u/7/x', '/u/%6De', '/u/%6De/posts', '/u/me/x/9', '/u/7/posts/more',
  '/p/1/q/2/r', '/p/1/q/2', '/p/1/q/2/s', '/p/1/z', '/p/%zz/q/2/r', '/p/1/q/%/r', '/p', '/w/z/end', '/w/z/other', '/w/a/b', '/w/a%2Fb/c',
  '/w/z/end/more', '/files/up', '/s/1', '/s/1/a/b', '/s/1/', '/s/%/a', '/s/1/%', '/m', '/m/', '/m/5', '/only/a', '/only/a/b', '/only', '/h', '/g/1',
  '/g/', '/g/%FF', '/g/%ff', '/g/a%2fb', '/UNKNOWN', '/a/b/c', '/%2F', '/a%2Fb', '/users/%', '/__proto__', '/a/__proto__', '/u/__proto__/posts',
  '/files/__proto__', '/files/constructor/toString', '/a/toString', '/a/hasOwnProperty/y', '/p/1/zzz/more',
  '/a/b/d', '/a/x/d', '/t/a:b', '/t/a%3Ab', '/7/x', '/7', '/7/x/y', '/p/__proto__', '/p/constructor'
]

const METHODS: readonly string[] = ['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']

function build(routes: readonly Route[]): { router: Router<string>; oracle: OracleRouter } {
  const router = new Router<string>()
  const oracle = new OracleRouter()
  for (const [method, pattern] of routes) {
    router.add(method, pattern, `${method} ${pattern}`)
    oracle.add(method, pattern, `${method} ${pattern}`)
  }
  return { router, oracle }
}

function assertSameEverywhere(routes: readonly Route[]): void {
  const { router, oracle } = build(routes)
  for (const path of PATHS) {
    for (const method of METHODS) {
      assert.deepStrictEqual(router.find(method, path), oracle.find(method, path), `${method} ${JSON.stringify(path)}`)
    }
  }
}

for (const [name, routes] of Object.entries(ROUTE_SETS)) {
  test(`router matches the oracle for ${name}`, () => assertSameEverywhere(routes))
}

for (const [name, routes] of Object.entries(STANDALONE_SETS)) {
  test(`router matches the oracle for ${name}`, () => assertSameEverywhere(routes))
}

test('router matches the oracle with every route set registered together', () => {
  const unique = Object.values(ROUTE_SETS).flat().filter(([m, p], i, all) => all.findIndex(([n, q]) => n === m && canonical(q) === canonical(p)) === i)
  assertSameEverywhere(unique)
})

test('a backtracked param never appears in the result', () => {
  const { router } = build([['GET', '/a/:x/b'], ['GET', '/a/*']])
  const match = router.find('GET', '/a/q/b/extra')
  assert.ok(match.kind === 'found')
  assert.deepEqual(Object.keys(match.params), ['wildcard'])
  assert.equal(match.params.wildcard, 'q/b/extra')
})

test('a plain segment matches and a segment with a lone percent answers not-found', () => {
  const { router } = build(ROUTE_SETS.existingRouterTests)
  assert.equal(router.find('GET', '/files/plain').kind, 'found')
  assert.equal(router.find('GET', '/files/%').kind, 'not-found')
})
