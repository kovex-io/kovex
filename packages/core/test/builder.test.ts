import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, createLogger, Controller, Get, type KovexBuilder, type RouteRegistrar, type Plugin } from '../src/index.ts'
import { registerControllers } from '../src/controllers/controllers.ts'

const quiet = () => new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false })

test('a plugin only sees the registration surface, not listen/close', () => {
  const plugin: Plugin = {
    name: 'p',
    install(app: KovexBuilder) {
      app.get('/p', () => 'x')
      // @ts-expect-error plugins must not start or stop the server
      app.listen
      // @ts-expect-error plugins must not start or stop the server
      app.close
    }
  }
  assert.equal(quiet().install(plugin).routes().length, 1)
})

test('Kovex satisfies KovexBuilder and RouteRegistrar', () => {
  const app = quiet()
  const builder: KovexBuilder = app
  const registrar: RouteRegistrar = app
  assert.equal(typeof builder.intercept, 'function')
  assert.equal(typeof registrar.route, 'function')
})

test('registerControllers works with any RouteRegistrar, not only Kovex', () => {
  const calls: [string, string][] = []
  const fake: RouteRegistrar = { route(method, pattern) { calls.push([method, pattern]); return this } }
  @Controller('/c')
  class C { @Get('/x') x() {} }
  registerControllers(fake, [C])
  assert.deepEqual(calls, [['GET', '/c/x']])
})

test('builder exposes dev, log and routes()', () => {
  const b: KovexBuilder = quiet()
  assert.equal(b.dev, false)
  assert.equal(typeof b.log.info, 'function')
  assert.deepEqual(b.routes(), [])
})
