import net from 'node:net'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { HttpStatus } from '../src/support/http/status.ts'
import { ContentNegotiation } from '../src/plugins/content-negotiation/index.ts'
import { errorsBuiltWhile, promisesCreatedWhile } from './helpers/request-cost.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'

const BUDGET_FILE = fileURLToPath(new URL('./guards/request-cost.budget.json', import.meta.url))
const CORE_SOURCE_MARKER = 'packages/core/src/'
const LOOPBACK = '127.0.0.1'
const WARM_UP_ROUNDS = 300
const JSON_BODY = '{"name":"a"}'

const REQUEST_NAMES = ['GET', 'POST'] as const

type RequestName = (typeof REQUEST_NAMES)[number]

const REQUESTS: Record<RequestName, string> = {
  GET: 'GET /users/42 HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n',
  POST: `POST /users HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: ${JSON_BODY.length}\r\nConnection: close\r\n\r\n${JSON_BODY}`
}

const budget: Record<RequestName, number> = JSON.parse(readFileSync(BUDGET_FILE, 'utf8'))

function costApp(): Kovex {
  const app = new Kovex({ banner: false, handleSignals: false, logRequests: false })
  app.install(ContentNegotiation)
  app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
  app.post('/users', (ctx) => ctx.reply(HttpStatus.Created, { id: '1', echoed: ctx.body }))
  return app
}

function sendOver(port: number, data: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, LOOPBACK, () => socket.write(data))
    socket.on('data', () => socket.end())
    socket.on('error', reject)
    socket.on('close', () => resolve())
  })
}

async function withWarmApp(use: (send: (data: string) => Promise<void>) => Promise<void>): Promise<void> {
  const app = costApp()
  const { port } = await app.listen(0, LOOPBACK)
  const send = (data: string): Promise<void> => sendOver(port, data)
  try {
    for (let round = 0; round < WARM_UP_ROUNDS; round++) {
      await send(REQUESTS.GET)
      await send(REQUESTS.POST)
    }
    await use(send)
  } finally {
    await app.close()
  }
}

for (const name of REQUEST_NAMES) {
  test(`a ${name} builds no Error`, async () => {
    await withWarmApp(async (send) => {
      assert.equal(await errorsBuiltWhile(() => send(REQUESTS[name])), 0)
    })
  })

  test(`a ${name} creates exactly its budgeted promises`, async () => {
    await withWarmApp(async (send) => {
      const created = await promisesCreatedWhile(() => send(REQUESTS[name]), CORE_SOURCE_MARKER)
      assert.equal(created, budget[name], `${name} created ${created} promises in Kovex code; budget is ${budget[name]}, lower or raise it in ${BUDGET_FILE}`)
    })
  })
}

test('a synchronous handler with no interceptors creates no promise in the pipeline', async () => {
  const app = new Kovex({ banner: false, handleSignals: false, logRequests: false })
  app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
  const handler = app.handler()
  const responder = new RecordingResponder()
  const request = rawRequest({ method: 'GET', target: '/users/42', headers: { host: 'x' } })
  const created = await promisesCreatedWhile(async () => { await handler(request, responder) }, CORE_SOURCE_MARKER)
  assert.equal(created, 0, `the pipeline created ${created} promises for a synchronous handler`)
  assert.equal(responder.status, HttpStatus.OK)
})
