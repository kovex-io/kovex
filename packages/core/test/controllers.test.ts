import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { Capability } from '../src/app/capabilities.ts'
import { Kovex } from '../src/app/app.ts'
import { Controller, Get, Post } from '../src/controllers/decorators.ts'
import { joinPaths } from '../src/controllers/controllers.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { route } from '../src/routing/spec.ts'
import type { Ctx } from '../src/context/ctx.ts'
import { first, present } from '../../../test-support/values.ts'

const mkApp = () => new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false }).provide(Capability.Validation)

test('joinPaths normalizes prefix and path', () => {
  const cases: [string, string, string][] = [
    ['/users', '/', '/users'], ['/users', '/:id', '/users/:id'], ['', '/x', '/x'],
    ['/', '/', '/'], ['', '/', '/'], ['/api/', '/x', '/api/x'], ['/api/', '/', '/api']
  ]
  for (const [prefix, path, want] of cases) assert.equal(joinPaths(prefix, path), want, `${prefix} + ${path}`)
})

const getUser = route({ summary: 'Get user', params: Type.Object({ id: Type.String() }) })

@Controller('/users')
class UserController {
  prefix = 'user:'
  @Get('/:id', getUser)
  getUser(ctx: Ctx<typeof getUser>) { return { id: this.prefix + ctx.params.id } }
  @Post('/') create() { return 'created' }
}

test('a class is instantiated once; handlers keep `this` and receive Ctx', async () => {
  const app = mkApp().controllers([UserController])
  const { port } = await app.listen(0)
  const r = await fetch(`http://127.0.0.1:${port}/users/42`)
  assert.deepEqual(await r.json(), { id: 'user:42' })
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/users`, { method: 'POST' })).text(), 'created')
  await app.close()
})

test('an instance with injected dependencies works', async () => {
  @Controller('/d')
  class WithDep {
    greeting: string
    constructor(greeting: string) { this.greeting = greeting }
    @Get('/') hi() { return this.greeting }
  }
  const app = mkApp().controllers([new WithDep('hello')])
  const { port } = await app.listen(0)
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/d`)).text(), 'hello')
  await app.close()
})

test('routes() exposes spec and defaults as route meta', () => {
  const app = mkApp().controllers([UserController])
  const r = present(app.routes().find((x) => x.method === 'GET'))
  assert.equal(r.pattern, '/users/:id')
  assert.equal(r.meta.operationId, 'UserController.getUser')
  assert.equal(r.meta.controller, 'UserController')
  assert.equal(r.meta.summary, 'Get user')
  assert.equal(r.meta.params, getUser.params)
  assert.equal(present(app.routes().find((x) => x.method === 'POST')).meta.operationId, 'UserController.create')
})

test('an explicit operationId is kept', () => {
  @Controller()
  class Op { @Get('/o', route({ operationId: 'custom' })) o() {} }
  assert.equal(first(mkApp().controllers([Op]).routes()).meta.operationId, 'custom')
})

test('duplicate method+path across controllers throws', () => {
  @Controller('/users')
  class Other { @Get('/:id') x() {} }
  assert.throws(() => mkApp().controllers([UserController, Other]), /Duplicate route/)
})

test('a class without @Controller throws and names the class', () => {
  class Naked { @Get('/n') n() {} }
  class Nothing {}
  assert.throws(() => mkApp().controllers([Naked]), /Naked is not decorated with @Controller/)
  assert.throws(() => mkApp().controllers([Nothing]), /Nothing is not decorated with @Controller/)
})

test('controllers() after listen() throws', async () => {
  const app = mkApp()
  await app.listen(0)
  assert.throws(() => app.controllers([UserController]), /after handler\(\) or listen\(\)/)
  await app.close()
})

test('duplicate route errors name the offending class and method', () => {
  @Controller('/users')
  class Other { @Get('/:id') x() {} }
  assert.throws(() => mkApp().controllers([UserController, Other]), /Other\.x.*Duplicate route/)
})

test('a params schema must only declare names present in the path', () => {
  const bad = route({ params: Type.Object({ id: Type.String() }) })
  @Controller('/z')
  class Bad { @Get('/', bad) z(_c: Ctx<typeof bad>) {} }
  assert.throws(() => mkApp().controllers([Bad]), /Bad\.z.*"id"/)
  const ok = route({ params: Type.Object({ id: Type.String() }) })
  @Controller('/z')
  class Good { @Get('/:id', ok) z(_c: Ctx<typeof ok>) {} }
  assert.doesNotThrow(() => mkApp().controllers([Good]))
})

test('a class whose constructor needs arguments must be passed as an instance', () => {
  @Controller('/n')
  class NeedsDep { dep: string; constructor(dep: string) { this.dep = dep } @Get('/') n() { return this.dep } }
  assert.throws(() => mkApp().controllers([NeedsDep]), /NeedsDep.*pass an instance/)
})

test('an overriding subclass registers only its own route for that method', () => {
  @Controller('/p')
  class Parent { @Get('/a') a() { return 'p' } }
  class Child extends Parent { @Get('/a2') override a() { return 'c' } }
  const patterns = mkApp().controllers([Child]).routes().map((r) => r.pattern)
  assert.deepEqual(patterns, ['/p/a2'])
})

test('a route label comes from the controller declaration, not from the class function name property', () => {
  @Controller('/named')
  class Named {
    @Get('/')
    list() {
      return []
    }
  }
  // A minifier may rename the function's name property; the label must not change with it.
  Object.defineProperty(Named, 'name', { value: 'renamed' })
  const app = new Kovex({ dev: false })
  app.controllers([Named])
  assert.equal(app.routes()[0]?.meta.operationId, 'Named.list')
})

test('each registration error states the controller, the member and the rule', () => {
  const declared = route({ params: Type.Object({ id: Type.String() }) })
  @Controller('/z')
  class Undeclared { @Get('/', declared) z(_c: Ctx<typeof declared>) {} }
  assert.throws(() => mkApp().controllers([Undeclared]),
    { message: 'Undeclared.z: GET /z: params schema declares "id", which is not a parameter of /z (parameters: none)' })
  @Controller('/n')
  class Needy { dep: string; constructor(dep: string) { this.dep = dep } @Get('/') n() { return this.dep } }
  assert.throws(() => mkApp().controllers([Needy]),
    { message: 'Needy has constructor parameters; pass an instance instead of the class' })
  @Controller('/s')
  class Shadowed { @Get('/') s() { return 's' } }
  const shadowed = new Shadowed()
  Object.defineProperty(shadowed, 's', { value: 's' })
  assert.throws(() => mkApp().controllers([shadowed]), { message: 'Shadowed.s is not a method' })
  class Plain {}
  assert.throws(() => mkApp().controllers([Plain]), { message: 'Plain is not decorated with @Controller' })
})
