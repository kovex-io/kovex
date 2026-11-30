import { Type as t } from 'typebox'
import { Kovex } from '../src/app/app.ts'
import { Controller, Get, Post } from '../src/controllers/decorators.ts'
import type { Ctx } from '../src/context/ctx.ts'
import { Empty, route, type ResponseOf } from '../src/routing/spec.ts'

// A key of the application's own is declared once; the verbs then check it like any other.
declare module '../src/routing/spec.ts' {
  interface RouteSpec { auditTag?: 'billing' | 'identity' }
}

// Type-level test: `pnpm typecheck` is the assertion. A reply that differs from the spec does not compile.
const User = t.Object({ id: t.String() })
const Problem = t.Object({ code: t.String() })
const withId = route({ params: t.Object({ id: t.String() }), response: { 200: User, 404: Problem } })
const queued = route({ response: { 201: User, 202: Empty } })
const removed = route({ response: { 204: Empty } })

function repliesMustMatchTheSpec(app: Kovex): void {
  app.get('/users/:id', withId, (ctx) => {
    const id: string = ctx.params.id
    if (id === '0') return ctx.reply(404, { code: 'USER_NOT_FOUND' })
    return ctx.reply(200, { id })
  })
  // @ts-expect-error: 202 is not a status this route declares
  app.get('/a/:id', withId, (ctx) => ctx.reply(202, { id: ctx.params.id }))
  // @ts-expect-error: id is a string
  app.get('/b/:id', withId, (ctx) => ctx.reply(200, { id: 1 }))
  // @ts-expect-error: extra is not in the schema of 200
  app.get('/c/:id', withId, (ctx) => ctx.reply(200, { id: ctx.params.id, extra: true }))
  // @ts-expect-error: 204 is sent without a body
  app.delete('/d', removed, (ctx) => ctx.reply(204, { id: '1' }))
  app.delete('/e', removed, (ctx) => ctx.reply(204))
}

function aPlainReturnMustBeTheSingleSuccessBody(app: Kovex): void {
  app.get('/users/:id', withId, (ctx) => ({ id: ctx.params.id }))
  app.get('/async/:id', withId, async (ctx) => ({ id: ctx.params.id }))
  // @ts-expect-error: id is a string
  app.get('/a/:id', withId, () => ({ id: 1 }))
  // The compiler does not look for extra properties in an inferred return; the run-time check catches this one.
  app.get('/b/:id', withId, (ctx) => ({ id: ctx.params.id, extra: true }))
  // @ts-expect-error: with the return annotated, extra is not in the schema of 200
  app.get('/b2/:id', withId, (ctx): ResponseOf<typeof withId, 200> => ({ id: ctx.params.id, extra: true }))
  // @ts-expect-error: with 201 and 202 declared, the handler must say which through ctx.reply
  app.post('/c', queued, () => ({ id: '1' }))
  app.post('/d', queued, (ctx) => ctx.reply(201, { id: '1' }))
  app.post('/e', queued, (ctx) => ctx.reply(202))
  // @ts-expect-error: the one 2xx of this route has no body
  app.delete('/f', removed, () => ({ id: '1' }))
  app.delete('/g', removed, () => undefined)
  app.delete('/h', removed, () => {})
}

function aKeyTheSpecDoesNotKnowIsRefused(app: Kovex): void {
  app.get('/a', { auditTag: 'billing' }, () => 'ok')
  // @ts-expect-error: sumary is a typo of summary
  app.get('/b', { sumary: 'typo' }, () => 'ok')
  // @ts-expect-error: not one of the declared audit tags
  app.get('/c', { auditTag: 'other' }, () => 'ok')
}

function routesWithoutAResponseMapAreNotChecked(app: Kovex): void {
  app.get('/a', () => 'anything')
  app.get('/b', (ctx) => ctx.reply(418, { any: 'body' }))
  app.get('/c', { summary: 'no response' }, (ctx) => ctx.reply(201, { any: 'body' }))
  app.get('/d', route({ params: t.Object({ id: t.String() }) }), (ctx) => ctx.params.id)
}

@Controller('/users')
class Users {
  @Get('/:id', withId) one(ctx: Ctx<typeof withId>) { return { id: ctx.params.id } }
  @Get('/reply/:id', withId) replied(ctx: Ctx<typeof withId>) { return ctx.reply(404, { code: 'X' }) }
  @Post('/', queued) async create(ctx: Ctx<typeof queued>) { return ctx.reply(202) }
  // @ts-expect-error: the method returns a number where the spec says { id: string }
  @Get('/wrong/:id', withId) wrong(_ctx: Ctx<typeof withId>) { return 1 }
  // @ts-expect-error: with 201 and 202 declared, a plain return cannot say which
  @Post('/plain', queued) plain(_ctx: Ctx<typeof queued>) { return { id: '1' } }
}

export { aKeyTheSpecDoesNotKnowIsRefused, repliesMustMatchTheSpec, aPlainReturnMustBeTheSingleSuccessBody, routesWithoutAResponseMapAreNotChecked, Users }
