import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { route, type BodyOf, type ParamsOf, type QueryOf, type QueryParams } from '../src/routing/spec.ts'
import type { Ctx } from '../src/context/ctx.ts'
import type { Params } from '../src/routing/router.ts'

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false

const withParams = route({ params: Type.Object({ id: Type.String() }) })
const bare = route({ summary: 'no params' })
const numeric = route({ params: Type.Object({ id: Type.Number() }) })

// compile-time assertions (checked by `pnpm typecheck`)
export const typedParams: Equal<ParamsOf<typeof withParams>, { id: string }> = true
// Validation coerces params, so the declared schema type is what handlers receive
export const coerced: Equal<ParamsOf<typeof numeric>, { id: number }> = true
export const untypedParams: Equal<ParamsOf<typeof bare>, Params> = true
const full = route({
  params: Type.Object({ id: Type.Integer() }),
  query: Type.Object({ limit: Type.Optional(Type.Integer()) }),
  body: Type.Object({ name: Type.String() })
})
export const fullParams: Equal<ParamsOf<typeof full>, { id: number }> = true
export const fullQuery: Equal<QueryOf<typeof full>, { limit?: number }> = true
export const fullBody: Equal<BodyOf<typeof full>, { name: string }> = true
export const noQuery: Equal<QueryOf<typeof bare>, QueryParams> = true
export const noBody: Equal<BodyOf<typeof bare>, unknown> = true
export function typedFullCtx(c: Ctx<typeof full>) {
  const name: string = c.body.name
  const limit: number | undefined = c.query.limit
  // @ts-expect-error `nope` is not in the body schema
  c.body.nope
  return [name, limit]
}

export function typedCtx(c: Ctx<typeof withParams>, loose: Ctx) {
  const id: string = c.params.id
  // @ts-expect-error `nope` is not a declared param
  c.params.nope
  const any: string | undefined = loose.params['whatever']
  return [id, any]
}

test('route() returns the same spec, frozen', () => {
  const spec = { summary: 'x', tags: ['a'] }
  const r = route(spec)
  assert.equal(r, spec)
  assert.ok(Object.isFrozen(r))
  assert.equal(r.summary, 'x')
})
