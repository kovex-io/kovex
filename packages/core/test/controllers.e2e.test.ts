import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { Capability } from '../src/app/capabilities.ts'
import { Kovex, Controller, Get, Post, route, createLogger, type Ctx } from '../src/index.ts'

const getUserSpec = route({ summary: 'Get user', params: Type.Object({ id: Type.String() }) })

@Controller('/users')
class UserController {
  @Get('/:id', getUserSpec)
  async getUser(ctx: Ctx<typeof getUserSpec>) { return { id: ctx.params.id, name: 'Alice' } }

  @Post('/', route({ summary: 'Create a new user' }))
  async createUser(ctx: Ctx) { return ctx.reply(201, { received: ctx.rawBody.toString() }) }
}

test('decorated controller served end to end through the public API', async () => {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false })
  app.provide(Capability.Validation).controllers([UserController])
  const { port } = await app.listen(0)
  const base = `http://127.0.0.1:${port}`

  const get = await fetch(`${base}/users/42`)
  assert.equal(get.status, 200)
  assert.deepEqual(await get.json(), { id: '42', name: 'Alice' })

  const post = await fetch(`${base}/users`, { method: 'POST', body: 'hi' })
  assert.equal(post.status, 201)
  assert.deepEqual(await post.json(), { received: 'hi' })

  const del = await fetch(`${base}/users/42`, { method: 'DELETE' })
  assert.equal(del.status, 405)
  assert.equal(del.headers.get('allow'), 'GET, HEAD')

  assert.equal((await fetch(`${base}/nope`)).status, 404)
  await app.close()
})
