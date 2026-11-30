import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { createLogger } from '../src/support/logging/logger.ts'

const VERBS = ['get', 'post', 'put', 'patch', 'delete'] as const
const newApp = (): Kovex => new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })

// A caller without types: how plain JavaScript reaches the verbs.
const loose = (app: Kovex, verb: (typeof VERBS)[number]) => (...args: unknown[]): void => { Reflect.apply(Reflect.get(app, verb), app, args) }

describe('route verbs', () => {
  test('a spec before the handler registers the route with that spec as its meta', () => {
    const spec = { summary: 'one user' }
    const app = newApp().get('/users/:id', spec, () => 'ok')
    assert.deepEqual(app.routes(), [{ method: HttpMethod.GET, pattern: '/users/:id', meta: spec }])
  })

  test('a handler alone registers the route with empty meta', () => {
    const app = newApp().post('/users', () => 'ok')
    assert.deepEqual(app.routes(), [{ method: HttpMethod.POST, pattern: '/users', meta: {} }])
  })

  for (const verb of VERBS) {
    test(`app.${verb}: the old argument order is refused with a message naming the new one`, () => {
      assert.throws(
        () => loose(newApp(), verb)('/x', () => 'ok', { summary: 'old order' }),
        { name: 'TypeError', message: `app.${verb}(pattern, handler, meta) was replaced by app.${verb}(pattern, spec, handler)` }
      )
    })

    test(`app.${verb}: a spec without a handler is refused`, () => {
      assert.throws(() => loose(newApp(), verb)('/x', { summary: 'no handler' }), { name: 'TypeError', message: `app.${verb}(/x): a handler is required` })
    })
  }
})
