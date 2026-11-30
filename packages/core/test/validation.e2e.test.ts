import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  Kovex, Controller, Get, Post, route, t, createLogger, HttpStatus, type Ctx
} from '../src/index.ts'
import { ContentNegotiation } from '../src/plugins/content-negotiation/index.ts'
import { Validation } from '../src/plugins/validation/index.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { jsonOf, records, text } from '../../../test-support/values.ts'

const CreateUser = t.Object({ name: t.String({ minLength: 1 }), email: t.String({ format: 'email' }) })
const createUser = route({ summary: 'Create a new user', body: CreateUser })
const getUser = route({ summary: 'Get user by ID', params: t.Object({ id: t.Integer({ minimum: 1 }) }) })

@Controller('/users')
class UserController {
  @Get('/:id', getUser)
  async get(ctx: Ctx<typeof getUser>) {
    const id: number = ctx.params.id
    return { id, name: 'Alice' }
  }

  @Post('/', createUser)
  async create(ctx: Ctx<typeof createUser>) {
    const email: string = ctx.body.email
    return ctx.reply(HttpStatus.Created, { status: 'created', user: { name: ctx.body.name, email } })
  }
}

const quiet = () => new Kovex({ logger: createLogger({ level: 'silent' }), dev: false, handleSignals: false })
const DEEP_BODY_LEVELS = 5_000
const JSON_HEADER = { 'content-type': 'application/json' }

async function start() {
  const app = quiet()
  app.install(ContentNegotiation)
  app.install(Validation)
  app.controllers([UserController])
  const { port } = await app.listen(0)
  return { app, url: `http://127.0.0.1:${port}` }
}

test('valid requests reach the typed handlers', async () => {
  const { app, url } = await start()
  const created = await fetch(`${url}/users`, { method: 'POST', headers: JSON_HEADER, body: JSON.stringify({ name: 'Alice', email: 'alice@example.com' }) })
  assert.equal(created.status, HttpStatus.Created)
  assert.deepEqual(await created.json(), { status: 'created', user: { name: 'Alice', email: 'alice@example.com' } })
  const found = await fetch(`${url}/users/7`)
  assert.deepEqual(await found.json(), { id: 7, name: 'Alice' })
  await app.close()
})

test('invalid input is reported field by field', async () => {
  const { app, url } = await start()
  const bad = await fetch(`${url}/users`, { method: 'POST', headers: JSON_HEADER, body: JSON.stringify({ name: 'A', email: 'nope', admin: true }) })
  assert.equal(bad.status, HttpStatus.UnprocessableContent)
  const errors = records((await jsonOf(bad)).details)
  assert.deepEqual(errors.map((e) => `${text(e.in)}${text(e.path)}`).sort(), ['body/admin', 'body/email'])
  for (const path of ['/users/abc', '/users/0']) {
    assert.equal((await fetch(url + path)).status, HttpStatus.UnprocessableContent, path)
  }
  await app.close()
})

test('wrong media type is 415 and malformed JSON is 400', async () => {
  const { app, url } = await start()
  const text = await fetch(`${url}/users`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'hello' })
  assert.equal(text.status, HttpStatus.UnsupportedMediaType)
  const broken = await fetch(`${url}/users`, { method: 'POST', headers: JSON_HEADER, body: '{"name":' })
  assert.equal(broken.status, HttpStatus.BadRequest)
  await app.close()
})

test('a validated route answers 400 to a body nested 5,000 levels and logs no unhandled error', async () => {
  const lines: string[] = []
  const app = new Kovex({ logger: createLogger({ level: 'debug', write: (line) => { lines.push(line) } }), dev: false, handleSignals: false })
  app.install(ContentNegotiation).install(Validation).controllers([UserController])
  const { port } = await app.listen(0)
  const deep = `${'['.repeat(DEEP_BODY_LEVELS)}${']'.repeat(DEEP_BODY_LEVELS)}`
  const res = await fetch(`http://127.0.0.1:${port}/users`, { method: 'POST', headers: JSON_HEADER, body: deep })
  assert.equal(res.status, HttpStatus.BadRequest)
  assert.equal(lines.filter((line) => line.includes(LogEvent.UnhandledError)).length, 0)
  await app.close()
})

test('a schema without the plugins that enforce it stops the app from starting', async () => {
  const onlyNegotiation = quiet().install(ContentNegotiation).controllers([UserController])
  await assert.rejects(onlyNegotiation.listen(0), /POST \/users declares a body schema but nothing provides "validation"/)
  const nothing = quiet().controllers([UserController])
  await assert.rejects(nothing.listen(0), /body-parsing/)
})

const numberedFile = route({ params: t.Object({ wildcard: t.Integer() }) })
const userFile = route({ params: t.Object({ id: t.Integer(), wildcard: t.String({ minLength: 3 }) }) })

async function startWildcards() {
  const app = quiet()
  app.install(Validation)
  app.get('/files/*', numberedFile, (ctx) => { const file: number = ctx.params.wildcard; return { file } })
  app.get('/u/:id/*', userFile, (ctx) => { const rest: string = ctx.params.wildcard; return { id: ctx.params.id, rest } })
  const { port } = await app.listen(0)
  return { app, url: `http://127.0.0.1:${port}` }
}

test('a typed wildcard is coerced by its schema', async () => {
  const { app, url } = await startWildcards()
  assert.deepEqual(await (await fetch(`${url}/files/12`)).json(), { file: 12 })
  await app.close()
})

test('a wildcard value that breaks its schema is a 422', async () => {
  const { app, url } = await startWildcards()
  for (const path of ['/files/abc', '/files/1/2', '/u/7/ab']) {
    assert.equal((await fetch(url + path)).status, HttpStatus.UnprocessableContent, path)
  }
  await app.close()
})

test('a wildcard of several segments is validated beside a named parameter', async () => {
  const { app, url } = await startWildcards()
  assert.deepEqual(await (await fetch(`${url}/u/7/a/b`)).json(), { id: 7, rest: 'a/b' })
  await app.close()
})
