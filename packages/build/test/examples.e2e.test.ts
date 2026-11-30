import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { REPO_ROOT } from './helpers/dev-fixture.ts'
import { runServer } from './helpers/run-server.ts'
import { jsonOf, record } from '../../../test-support/values.ts'

// Decorators need a transform step, so every example is started the way its header comment says.
const TRANSFORM_ARGS = ['--import', 'tsx']
const OK = 200
const RUNNABLE_EXAMPLES = [
  { entry: 'examples/basic/main.ts', path: '/hello' },
  { entry: 'examples/controllers/main.ts', path: '/users/7' },
  { entry: 'examples/validation/main.ts', path: '/users/7' }
] as const

for (const example of RUNNABLE_EXAMPLES) {
  test(`${example.entry} starts and answers ${example.path}`, async () => {
    const server = await runServer(join(REPO_ROOT, example.entry), TRANSFORM_ARGS)
    try {
      const response = await fetch(`${server.url}${example.path}`)
      assert.equal(response.status, OK)
    } finally {
      await server.stop()
    }
  })
}

const BASIC_EXAMPLE = 'examples/basic/main.ts'
const MISSING_ORDER_PATH = '/orders/missing'
const NOT_FOUND = 404
const ORDER_NOT_FOUND_CODE = 'ORDER_NOT_FOUND'

test("the basic example maps a domain exception to a 404 in the app's error shape", async () => {
  const server = await runServer(join(REPO_ROOT, BASIC_EXAMPLE), TRANSFORM_ARGS)
  try {
    const response = await fetch(`${server.url}${MISSING_ORDER_PATH}`)
    assert.equal(response.status, NOT_FOUND)
    assert.equal(record(await jsonOf(response)).code, ORDER_NOT_FOUND_CODE)
  } finally {
    await server.stop()
  }
})

const ORDERS_PATH = '/orders'
const ORDER_PATH = '/orders/7'
const CREATED = 201
const NO_CONTENT = 204
const NO_BODY = ''

test('the basic example answers 201 for a plain return and 204 with no body, as its routes declare', async () => {
  const server = await runServer(join(REPO_ROOT, BASIC_EXAMPLE), TRANSFORM_ARGS)
  try {
    const created = await fetch(`${server.url}${ORDERS_PATH}`, { method: 'POST' })
    assert.equal(created.status, CREATED)
    assert.equal(typeof record(await jsonOf(created)).id, 'string')
    const removed = await fetch(`${server.url}${ORDER_PATH}`, { method: 'DELETE' })
    assert.equal(removed.status, NO_CONTENT)
    assert.equal(await removed.text(), NO_BODY)
  } finally {
    await server.stop()
  }
})
