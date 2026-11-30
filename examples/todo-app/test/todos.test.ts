import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpHeader, HttpMethod, HttpStatus, MediaType, type JsonValue, type Kovex } from '@kovex/core'
import { inject, type InjectResponse } from '@kovex/core/testing'
import { createTodoApp } from '../src/app.ts'
import { TodoDefaults } from '../src/config.ts'
import { TodoLimits, TodoPaths, todoPath } from '../src/todo-contract.ts'
import { TodoErrorCode } from '../src/todo-routes.ts'
import { INDEX_MARKER, TestWorkspace, arrayOf, objectOf, stringOf } from './support.ts'

const FIRST_TITLE = 'Write the tests first'
const EDITED_TITLE = 'Write the tests first, then the code'
const UNKNOWN_ID = 999_999
const NOT_A_NUMBER_ID = 'abc'
const BLANK_TITLE = '   '
const TITLE_CHARACTER = 'x'
const RATE_LIMIT_ADDRESS = '10.0.0.7'
const SPA_PAGE = '/some/page'
const LIVENESS_PATH = '/health'
const READINESS_PATH = '/ready'
const UNLIMITED_READS = 3
const HTML_ACCEPT = { [HttpHeader.Accept]: `${MediaType.Html},*/*;q=0.8` }

let workspace: TestWorkspace
let app: Kovex

before(async () => {
  workspace = await TestWorkspace.create()
  app = createTodoApp({ databaseUrl: workspace.databaseUrl, publicDir: workspace.publicDir })
})

after(async () => {
  await app.close()
  await workspace.remove()
})

const send = (method: string, path: string, body?: Record<string, unknown>): Promise<InjectResponse> =>
  inject(app, { method, path, ...(body === undefined ? {} : { body }) })

async function createTodo(title: string): Promise<{ readonly [key: string]: JsonValue }> {
  const response = await send(HttpMethod.POST, TodoPaths.todos, { title })
  assert.equal(response.status, HttpStatus.Created, response.text())
  return objectOf(response.json())
}

test('POST /api/todos creates an open todo and answers 201 with it', async () => {
  const todo = await createTodo(FIRST_TITLE)
  assert.equal(todo.title, FIRST_TITLE)
  assert.equal(todo.done, false)
  assert.equal(typeof todo.id, 'number')
  assert.ok(!Number.isNaN(Date.parse(stringOf(todo.createdAt))))
})

test('GET /api/todos lists the todos that were created', async () => {
  const created = await createTodo(FIRST_TITLE)
  const response = await send(HttpMethod.GET, TodoPaths.todos)
  assert.equal(response.status, HttpStatus.OK)
  const ids = arrayOf(objectOf(response.json()).todos).map((todo) => objectOf(todo).id)
  assert.ok(ids.includes(Number(created.id)))
})

test('PATCH /api/todos/:id with done toggles the todo', async () => {
  const created = await createTodo(FIRST_TITLE)
  const response = await send(HttpMethod.PATCH, todoPath(Number(created.id)), { done: true })
  assert.equal(response.status, HttpStatus.OK, response.text())
  assert.equal(objectOf(response.json()).done, true)
})

test('PATCH /api/todos/:id with a title edits the title', async () => {
  const created = await createTodo(FIRST_TITLE)
  const response = await send(HttpMethod.PATCH, todoPath(Number(created.id)), { title: EDITED_TITLE })
  assert.equal(response.status, HttpStatus.OK, response.text())
  assert.equal(objectOf(response.json()).title, EDITED_TITLE)
})

test('DELETE /api/todos/:id removes the todo and answers 204', async () => {
  const created = await createTodo(FIRST_TITLE)
  const response = await send(HttpMethod.DELETE, todoPath(Number(created.id)))
  assert.equal(response.status, HttpStatus.NoContent)
  const list = await send(HttpMethod.GET, TodoPaths.todos)
  const ids = arrayOf(objectOf(list.json()).todos).map((todo) => objectOf(todo).id)
  assert.ok(!ids.includes(Number(created.id)))
})

test('an unknown id answers 404 with the framework error body on PATCH and DELETE', async () => {
  for (const method of [HttpMethod.PATCH, HttpMethod.DELETE]) {
    const response = await send(method, todoPath(UNKNOWN_ID), method === HttpMethod.PATCH ? { done: true } : undefined)
    assert.equal(response.status, HttpStatus.NotFound, `${method}: ${response.text()}`)
    assert.equal(objectOf(response.json()).code, TodoErrorCode.notFound)
  }
})

test('an id that is not a positive integer answers 400', async () => {
  const response = await send(HttpMethod.DELETE, todoPath(NOT_A_NUMBER_ID))
  assert.equal(response.status, HttpStatus.BadRequest, response.text())
})

test('an empty, blank or too long title answers 400', async () => {
  const tooLong = TITLE_CHARACTER.repeat(TodoLimits.titleMaxLength + 1)
  for (const title of ['', BLANK_TITLE, tooLong]) {
    const response = await send(HttpMethod.POST, TodoPaths.todos, { title })
    assert.equal(response.status, HttpStatus.BadRequest, `${JSON.stringify(title.slice(0, 8))}: ${response.text()}`)
  }
})

test('a PATCH with no field to change answers 400', async () => {
  const created = await createTodo(FIRST_TITLE)
  const response = await send(HttpMethod.PATCH, todoPath(Number(created.id)), {})
  assert.equal(response.status, HttpStatus.BadRequest, response.text())
})

test('GET /health answers 200 and GET /ready answers 200 once the database answers', async () => {
  const health = await send(HttpMethod.GET, LIVENESS_PATH)
  assert.equal(health.status, HttpStatus.OK)
  const ready = await send(HttpMethod.GET, READINESS_PATH)
  assert.equal(ready.status, HttpStatus.OK, ready.text())
})

test('replies carry the security headers', async () => {
  const response = await send(HttpMethod.GET, TodoPaths.todos)
  assert.equal(response.headers[HttpHeader.XContentTypeOptions], 'nosniff')
})

test('an unknown page that a browser asks for gets the single page', async () => {
  const response = await inject(app, { path: SPA_PAGE, headers: HTML_ACCEPT })
  assert.equal(response.status, HttpStatus.OK)
  assert.ok(response.text().includes(INDEX_MARKER))
})

test('writes over the limit answer 429 while reads are not limited', async () => {
  const limited = createTodoApp({ databaseUrl: workspace.databaseUrl, publicDir: workspace.publicDir, writeLimit: { max: 1, windowMs: TodoDefaults.writeWindowMs } })
  try {
    const write = (): Promise<InjectResponse> =>
      inject(limited, { method: HttpMethod.POST, path: TodoPaths.todos, body: { title: FIRST_TITLE }, remoteAddress: RATE_LIMIT_ADDRESS })
    assert.equal((await write()).status, HttpStatus.Created)
    assert.equal((await write()).status, HttpStatus.TooManyRequests)
    for (let read = 0; read < UNLIMITED_READS; read++) {
      const list = await inject(limited, { path: TodoPaths.todos, remoteAddress: RATE_LIMIT_ADDRESS })
      assert.equal(list.status, HttpStatus.OK)
    }
  } finally {
    await limited.close()
  }
})
