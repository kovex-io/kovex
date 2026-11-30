import { test } from 'node:test'
import assert from 'node:assert/strict'
import { composeRunner, Phase, PHASE_SEQUENCE, type Interceptor } from '../src/app/request/pipeline.ts'
import { Reply } from '../src/context/reply.ts'
import { Ctx } from '../src/context/ctx.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { ofWrongType } from '../../../test-support/values.ts'
import { rawRequest } from './helpers/raw-http.ts'

const ctx = new Ctx(rawRequest({ method: 'GET', target: '/' }), Object.create(null), createLogger({ level: 'silent' }))
const entry = (phase: Phase, seq: number, fn: Interceptor) => ({ phase, fn, seq })
const ok = (v = 'ok') => new Reply(200, {}, v)
const RECOVERED = 599
const recovered = (): Reply => new Reply(RECOVERED, {}, null)
const compose = (entries: readonly ReturnType<typeof entry>[]) => composeRunner(entries, recovered)

test('runs phases in order regardless of insertion order, then the terminal', async () => {
  const order: string[] = []
  const mk = (name: string): Interceptor => async (_c, next) => { order.push(name); return next() }
  const run = compose([
    entry('call', 0, mk('call')), entry('security', 1, mk('security')),
    entry('setup', 2, mk('setup')), entry('monitoring', 3, mk('monitoring'))
  ])
  await run(ctx, async () => { order.push('terminal'); return ok() })
  assert.deepEqual(order, ['setup', 'monitoring', 'security', 'call', 'terminal'])
})

test('the negotiation phase runs after security and before validation', async () => {
  const order: string[] = []
  const mk = (name: string): Interceptor => async (_c, next) => { order.push(name); return next() }
  const run = compose([entry('validation', 0, mk('validation')), entry('negotiation', 1, mk('negotiation')), entry('security', 2, mk('security'))])
  await run(ctx, async () => ok())
  assert.deepEqual(order, ['security', 'negotiation', 'validation'])
})

test('within one phase, registration order (seq) decides', async () => {
  const order: string[] = []
  const mk = (name: string): Interceptor => async (_c, next) => { order.push(name); return next() }
  const run = compose([entry('call', 2, mk('c')), entry('call', 0, mk('a')), entry('call', 1, mk('b'))])
  await run(ctx, async () => ok())
  assert.deepEqual(order, ['a', 'b', 'c'])
})

test('an interceptor can short-circuit; later ones and the terminal never run', async () => {
  let reached = false
  const run = compose([
    entry('security', 0, async () => new Reply(401, {}, null)),
    entry('call', 1, async (_c, next) => { reached = true; return next() })
  ])
  const r = await run(ctx, async () => { reached = true; return ok() })
  assert.equal(r.status, 401)
  assert.equal(reached, false)
})

test('an interceptor sees and can modify the downstream reply', async () => {
  const run = compose([entry('monitoring', 0, async (_c, next) => { const r = await next(); r.headers['x'] = '1'; return r })])
  const r = await run(ctx, async () => ok())
  assert.equal(r.headers['x'], '1')
})

test('composing does not mutate or depend on the input array afterwards', async () => {
  const input = [entry('call', 0, async (_c, next) => next())]
  const run = compose(input)
  input.length = 0
  const r = await run(ctx, async () => ok('still works'))
  assert.equal(r.body, 'still works')
})

test('with no interceptors the terminal result is returned directly', async () => {
  const run = compose([])
  assert.equal((await run(ctx, async () => ok('t'))).body, 't')
})

test('Phase names every stage once, in pipeline order', () => {
  assert.deepEqual([...PHASE_SEQUENCE], ['setup', 'monitoring', 'security', 'negotiation', 'validation', 'call', 'fallback'])
  assert.deepEqual(Object.values(Phase), [...PHASE_SEQUENCE])
})

test('an outer interceptor resumes with a Reply when an inner interceptor rejects', async () => {
  const run = compose([
    entry(Phase.Monitoring, 0, async (_c, next) => { const r = await next(); r.headers['x-outer'] = '1'; return r }),
    entry(Phase.Security, 0, async () => { throw new Error('boom') })
  ])
  const reply = await run(ctx, async () => ok())
  assert.equal(reply.status, RECOVERED)
  assert.equal(reply.headers['x-outer'], '1')
})

test('a synchronous throw from an inner interceptor is converted too', async () => {
  const run = compose([
    entry(Phase.Monitoring, 0, async (_c, next) => { const r = await next(); r.headers['x-outer'] = '1'; return r }),
    entry(Phase.Security, 0, () => { throw new Error('boom') })
  ])
  const reply = await run(ctx, async () => ok())
  assert.equal(reply.status, RECOVERED)
  assert.equal(reply.headers['x-outer'], '1')
})

test('toReply receives the error and the ctx once', async () => {
  const seen: Array<{ message: string; ctx: Ctx }> = []
  const record = (err: unknown, c: Ctx): Reply => {
    seen.push({ message: err instanceof Error ? err.message : String(err), ctx: c })
    return new Reply(RECOVERED, {}, null)
  }
  const run = composeRunner([
    entry(Phase.Monitoring, 0, async (_c, next) => next()),
    entry(Phase.Security, 0, async () => { throw new Error('boom') })
  ], record)
  await run(ctx, async () => ok())
  assert.equal(seen.length, 1)
  assert.equal(seen[0]?.message, 'boom')
  assert.equal(seen[0]?.ctx, ctx)
})

test('an error the outermost interceptor rejects with reaches the caller', async () => {
  const run = compose([entry(Phase.Monitoring, 0, async () => { throw new Error('boom') })])
  await assert.rejects(async () => run(ctx, async () => ok()), /boom/)
})

const NOT_A_REPLY = 'An interceptor must return the Reply from next() or a new Reply'
const FAILED = 500
const decorate: Interceptor = async (_ctx, next) => { const reply = await next(); reply.headers['x-outer'] = '1'; return reply }
const NOTHING: unknown = undefined
const notAReplyCases: readonly (readonly [string, Interceptor])[] = [
  ['an object that is not a Reply', async () => ofWrongType<Reply>({})],
  ['nothing, because return was forgotten', async (_ctx, next) => { await next(); return ofWrongType<Reply>(NOTHING) }]
]

for (const [label, inner] of notAReplyCases) {
  test(`an inner interceptor returning ${label} becomes an error reply the outer one decorates`, async () => {
    const seen: unknown[] = []
    const pipeline = composeRunner(
      [entry(Phase.Security, 0, decorate), entry(Phase.Validation, 1, inner)],
      (err) => { seen.push(err); return new Reply(FAILED, {}, 'failed') }
    )
    const reply = await pipeline(ctx, async () => ok())
    assert.equal(reply.status, FAILED)
    assert.equal(reply.headers['x-outer'], '1')
    assert.equal(seen.length, 1)
    const [cause] = seen
    assert.ok(cause instanceof TypeError)
    assert.equal(cause.message, NOT_A_REPLY)
  })
}

test('with no interceptors the runner hands back the terminal Reply itself, not a promise', () => {
  const reply = ok('now')
  assert.equal(composeRunner([], recovered)(ctx, () => reply), reply)
})

const outerHeader: Interceptor = async (_c, next) => { const reply = await next(); reply.headers['x-outer'] = '1'; return reply }

test('a synchronous throw from the terminal reaches the interceptor above as the converted Reply', async () => {
  const run = composeRunner([entry(Phase.Monitoring, 0, outerHeader)], recovered)
  const reply = await run(ctx, () => { throw new Error('boom') })
  assert.equal(reply.status, RECOVERED)
  assert.equal(reply.headers['x-outer'], '1')
})

test('a synchronous terminal reaches the interceptor above as a Reply', async () => {
  const run = composeRunner([entry(Phase.Monitoring, 0, outerHeader)], recovered)
  const reply = await run(ctx, () => ok('sync'))
  assert.equal(reply.body, 'sync')
  assert.equal(reply.headers['x-outer'], '1')
})

test('an error the outermost interceptor throws synchronously is thrown to the caller', () => {
  const run = compose([entry(Phase.Monitoring, 0, () => { throw new Error('boom') })])
  assert.throws(() => run(ctx, async () => ok()), /boom/)
})

test('the runner awaits a custom thenable terminal below an interceptor', async () => {
  const thenable = { then: (resolve: (value: Reply) => void): void => { resolve(ok('thenable')) } }
  const run = compose([entry(Phase.Monitoring, 0, outerHeader)])
  const reply = await run(ctx, () => ofWrongType<Promise<Reply>>(thenable))
  assert.equal(reply.body, 'thenable')
  assert.equal(reply.headers['x-outer'], '1')
})
