import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { Controller, Get, Post, Put, Patch, Delete, getControllerMeta } from '../src/controllers/decorators.ts'
import { route, type RouteSpec } from '../src/routing/spec.ts'
import type { Ctx } from '../src/context/ctx.ts'
import { first, present, record } from '../../../test-support/values.ts'

const withId = route({ summary: 'Get user', params: Type.Object({ id: Type.String() }) })
const bare = route({ summary: 'bare' })

@Controller('/users')
class Users {
  @Get('/:id', withId) getUser(ctx: Ctx<typeof withId>) { return ctx.params.id }
  @Post('/') create() {}
}

test('collects prefix, routes, names and specs', () => {
  const meta = present(getControllerMeta(Users))
  assert.equal(meta.controller, true)
  assert.equal(meta.prefix, '/users')
  assert.deepEqual(meta.routes.map((r) => [r.method, r.path, r.name]), [['GET', '/:id', 'getUser'], ['POST', '/', 'create']])
  assert.equal(first(meta.routes).spec, withId)
  assert.deepEqual(present(meta.routes[1]).spec, {})
})

test('all five verbs map to their HTTP method', () => {
  @Controller()
  class V {
    @Get('/g') g() {}
    @Post('/p') p() {}
    @Put('/u') u() {}
    @Patch('/a') a() {}
    @Delete('/d') d() {}
  }
  assert.deepEqual(present(getControllerMeta(V)).routes.map((r) => r.method), ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'])
  assert.equal(present(getControllerMeta(V)).prefix, '')
})

test('a subclass inherits routes and never mutates the parent metadata', () => {
  @Controller('/base')
  class A { @Get('/a') a() {} }
  class B extends A { @Get('/b') b() {} }
  assert.deepEqual(present(getControllerMeta(B)).routes.map((r) => r.path), ['/a', '/b'])
  assert.equal(present(getControllerMeta(B)).prefix, '/base')
  assert.deepEqual(present(getControllerMeta(A)).routes.map((r) => r.path), ['/a'])
})

test('a subclass can override the prefix without touching the parent', () => {
  @Controller('/base')
  class A { @Get('/a') a() {} }
  @Controller('/other')
  class C extends A {}
  assert.equal(present(getControllerMeta(C)).prefix, '/other')
  assert.equal(present(getControllerMeta(A)).prefix, '/base')
  assert.equal(present(getControllerMeta(C)).routes.length, 1)
})

test('classes without any decorator have no controller metadata', () => {
  class Plain {}
  assert.equal(getControllerMeta(Plain), undefined)
})

test('invalid declarations fail loudly when the class is defined', () => {
  assert.throws(() => { class X { @Get('x') m() {} } ; return X }, /must start with "\/"/)
  assert.throws(() => { @Controller('users') class X {} ; return X }, /prefix/i)
  assert.throws(() => { class X { @Get('/x') static m() {} } ; return X }, /public instance methods: m/)
  assert.throws(() => { class X { @Get('/x') #m() {} ; static call(instance: X): void { instance.#m() } } ; return X }, /public instance methods/)
  assert.throws(() => { class X { @Get('/x') [Symbol.iterator]() {} } ; return X }, /public instance methods/)
})

test('metadata does not collide with user metadata keys', () => {
  function tag(_v: unknown, c: ClassMethodDecoratorContext) { c.metadata['routes'] = 'mine' }
  @Controller('/m')
  class M { @tag @Get('/x') x() {} }
  assert.equal(record(Reflect.get(M, Symbol.metadata)).routes, 'mine')
  assert.equal(present(getControllerMeta(M)).routes.length, 1)
})

// compile-time: the handler's ctx annotation must match the spec given to the decorator
export class TypeChecks {
  // @ts-expect-error spec has no params, handler claims `id`
  @Get('/:id', bare) wrong(_ctx: Ctx<typeof withId>) {}
  @Get('/:id', withId) right(_ctx: Ctx<typeof withId>) {}
  @Get('/plain') plain(_ctx: Ctx) {}
}

// compile-time: omitted, empty, or loosely typed specs must not let a handler claim typed params
const loose: RouteSpec = { summary: 'loose' }
export class TypeChecksLoose {
  // @ts-expect-error no spec, handler claims typed params
  @Get('/:id') noSpec(_ctx: Ctx<typeof withId>) {}
  // @ts-expect-error empty spec, handler claims typed params
  @Get('/:id', {}) emptySpec(_ctx: Ctx<typeof withId>) {}
  // @ts-expect-error spec typed as RouteSpec, handler claims typed params
  @Get('/:id', loose) looseSpec(_ctx: Ctx<typeof withId>) {}
  @Get('/:id', withId) noCtxParam() {}
}

test('overriding a decorated method replaces its inherited routes', () => {
  @Controller('/p')
  class Parent {
    @Get('/a') a() {}
    @Get('/keep') keep() {}
  }
  class Child extends Parent { @Get('/a2') override a() {} }
  const child = present(getControllerMeta(Child)).routes.map((r) => `${r.name}:${r.path}`)
  assert.deepEqual(child.sort(), ['a:/a2', 'keep:/keep'])
  assert.deepEqual(present(getControllerMeta(Parent)).routes.map((r) => `${r.name}:${r.path}`).sort(), ['a:/a', 'keep:/keep'])
})

test('several decorators on one method in the same class are all kept', () => {
  @Controller()
  class Multi { @Get('/m') @Post('/m') m() {} }
  assert.deepEqual(present(getControllerMeta(Multi)).routes.map((r) => r.method).sort(), ['GET', 'POST'])
})

const withBody = route({ body: Type.Object({ name: Type.String() }) })
const withOtherBody = route({ body: Type.Object({ title: Type.String() }) })
export class TypeChecksBody {
  @Post('/a', withBody) ok(_ctx: Ctx<typeof withBody>) {}
  // @ts-expect-error handler claims a different body schema than the spec
  @Post('/b', withBody) wrongBody(_ctx: Ctx<typeof withOtherBody>) {}
  // @ts-expect-error handler claims a body but the spec has none
  @Post('/c') noSpecBody(_ctx: Ctx<typeof withBody>) {}
}
