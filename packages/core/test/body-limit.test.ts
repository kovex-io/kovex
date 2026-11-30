import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/index.ts'
import { createBodyLimitFor, NO_ROUTE_LIMITS } from '../src/app/request/body-limit.ts'
import type { RouteEntry } from '../src/app/request/request-handler.ts'
import { RouteTable } from '../src/routing/route-table.ts'
import { route, type RouteMeta } from '../src/routing/spec.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { Bytes } from '../src/support/text/units.ts'

const UPLOAD_PATTERN = '/upload'
const PLAIN_PATTERN = '/plain'
const ITEM_PATTERN = '/items/:id'
const ROUTE_LIMIT_BYTES = 2 * Bytes.MiB
const BODY_ABOVE_DEFAULT_BYTES = 1.5 * Bytes.MiB
const STATUS_OK = 200
const NOT_POSITIVE_SAFE_INTEGERS: readonly unknown[] = [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '1']

function entryFor(method: string, pattern: string, meta: RouteMeta): RouteEntry {
  return { handler: () => undefined, method, pattern, meta }
}

function tableOf(routes: readonly { method: string; pattern: string; meta: RouteMeta }[]): RouteTable<RouteEntry> {
  const table = new RouteTable<RouteEntry>()
  for (const { method, pattern, meta } of routes) table.add(method, pattern, entryFor(method, pattern, meta), meta)
  return table
}

const routesWithLimits = tableOf([
  { method: HttpMethod.POST, pattern: UPLOAD_PATTERN, meta: { bodyLimit: ROUTE_LIMIT_BYTES } },
  { method: HttpMethod.POST, pattern: ITEM_PATTERN, meta: { bodyLimit: Bytes.KiB } },
  { method: HttpMethod.POST, pattern: PLAIN_PATTERN, meta: {} }
])
const routesWithoutLimits = tableOf([{ method: HttpMethod.POST, pattern: PLAIN_PATTERN, meta: {} }])

test('createBodyLimitFor gives the bodyLimit of the route a method and target match', () => {
  const limitFor = createBodyLimitFor(routesWithLimits)
  assert.equal(limitFor(HttpMethod.POST, UPLOAD_PATTERN), ROUTE_LIMIT_BYTES)
  assert.equal(limitFor(HttpMethod.POST, '/items/7?draft=1'), Bytes.KiB)
})

test('createBodyLimitFor gives undefined for a target no route matches', () => {
  const limitFor = createBodyLimitFor(routesWithLimits)
  assert.equal(limitFor(HttpMethod.POST, '/missing'), undefined)
  assert.equal(limitFor(HttpMethod.GET, UPLOAD_PATTERN), undefined)
})

test('createBodyLimitFor gives undefined for a route that declares no bodyLimit', () => {
  assert.equal(createBodyLimitFor(routesWithLimits)(HttpMethod.POST, PLAIN_PATTERN), undefined)
})

test('an app where no route declares bodyLimit gets NO_ROUTE_LIMITS', () => {
  assert.equal(createBodyLimitFor(routesWithoutLimits), NO_ROUTE_LIMITS)
})

for (const bad of NOT_POSITIVE_SAFE_INTEGERS) {
  test(`route({ bodyLimit: ${String(bad)} }) is refused when registered`, () => {
    const app = new Kovex({ handleSignals: false })
    const spec: RouteMeta = { bodyLimit: bad }
    assert.throws(() => app.post(UPLOAD_PATTERN, spec, () => undefined), (error: unknown) =>
      error instanceof TypeError && error.message.includes(`POST ${UPLOAD_PATTERN}`))
  })
}

test('a 1.5 MiB POST reaches the handler of a route with bodyLimit 2 MiB on the default transport', async () => {
  const app = new Kovex({ handleSignals: false, banner: false, logRequests: false })
  app.post(UPLOAD_PATTERN, route({ bodyLimit: ROUTE_LIMIT_BYTES }), (ctx) => String(ctx.rawBody.length))
  const { port } = await app.listen(0, '127.0.0.1')
  try {
    const response = await fetch(`http://127.0.0.1:${port}${UPLOAD_PATTERN}`, { method: 'POST', body: new Uint8Array(BODY_ABOVE_DEFAULT_BYTES) })
    assert.equal(response.status, STATUS_OK)
    assert.equal(await response.text(), String(BODY_ABOVE_DEFAULT_BYTES))
  } finally {
    await app.close()
  }
})

test('app.bodyLimitFor() answers the bodyLimit of the route a target reaches', () => {
  const app = new Kovex({ handleSignals: false, banner: false, logRequests: false })
  app.post(UPLOAD_PATTERN, route({ bodyLimit: ROUTE_LIMIT_BYTES }), () => undefined)
  app.post(PLAIN_PATTERN, () => undefined)
  const limitFor = app.bodyLimitFor()
  assert.equal(limitFor(HttpMethod.POST, `${UPLOAD_PATTERN}?x=1`), ROUTE_LIMIT_BYTES)
  assert.equal(limitFor(HttpMethod.POST, PLAIN_PATTERN), undefined)
})
