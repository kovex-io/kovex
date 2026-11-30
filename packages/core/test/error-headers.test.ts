import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { Cors } from '../src/plugins/cors/cors.ts'
import { SecurityHeaders } from '../src/plugins/security-headers/security-headers.ts'
import { RateLimit } from '../src/plugins/rate-limit/rate-limit.ts'
import { ContentNegotiation } from '../src/plugins/content-negotiation/content-negotiation.ts'
import { Validation } from '../src/plugins/validation/validation.ts'
import { Phase } from '../src/app/request/pipeline.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { Reply } from '../src/context/reply.ts'
import { t } from '../src/index.ts'
import { ofWrongType } from '../../../test-support/values.ts'

const ALLOWED = 'https://app.example'
const ITEM = t.Object({ name: t.String() })
const CASES = [
  { status: 422, headers: { 'content-type': 'application/json' }, body: '{"name":1}' },
  { status: 400, headers: { 'content-type': 'application/json' }, body: '{' },
  { status: 415, headers: { 'content-type': 'application/xml' }, body: '<a/>' }
] as const

function appWith(logLines: string[] = []): Kovex {
  const logger = createLogger({ format: 'json', write: (line) => logLines.push(line) })
  const app = new Kovex({ logger, dev: true, handleSignals: false })
  app.install(Cors, { origin: ALLOWED })
  app.install(SecurityHeaders)
  app.install(RateLimit, { max: 100, windowMs: 60_000 })
  app.install(ContentNegotiation)
  app.install(Validation)
  app.post('/items', { body: ITEM }, (ctx) => ({ created: ctx.body }))
  return app
}

for (const row of CASES) {
  test(`${row.status} carries CORS, security and rate-limit headers`, async () => {
    const app = appWith()
    const { port } = await app.listen(0)
    try {
      const response = await fetch(`http://127.0.0.1:${port}/items`, {
        method: 'POST', headers: { ...row.headers, origin: ALLOWED }, body: row.body
      })
      assert.equal(response.status, row.status)
      assert.equal(response.headers.get('access-control-allow-origin'), ALLOWED)
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
      assert.notEqual(response.headers.get('ratelimit-limit'), null)
    } finally {
      await app.close()
    }
  })
}

test('an interceptor-thrown 500 is logged once', async () => {
  const lines: string[] = []
  const app = appWith(lines)
  app.intercept(Phase.Validation, async () => { throw new Error('x') })
  const { port } = await app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/items`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' })
    assert.equal(response.status, 500)
    assert.equal(lines.filter((line) => line.includes(LogEvent.UnhandledError)).length, 1)
  } finally {
    await app.close()
  }
})

test('a non-Reply from an interceptor is a 500 with x-request-id', async () => {
  const app = appWith()
  app.intercept(Phase.Validation, async () => ofWrongType<Reply>({}))
  const { port } = await app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/items`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' })
    assert.equal(response.status, 500)
    assert.notEqual(response.headers.get('x-request-id'), null)
  } finally {
    await app.close()
  }
})

test('a throw from the outermost interceptor is still one logged 500 with x-request-id', async () => {
  const lines: string[] = []
  const logger = createLogger({ format: 'json', write: (line) => lines.push(line) })
  const app = new Kovex({ logger, dev: true, handleSignals: false })
  app.intercept(Phase.Setup, async () => { throw new Error('outermost') })
  app.get('/items', () => 'never')
  const { port } = await app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/items`)
    assert.equal(response.status, 500)
    assert.notEqual(response.headers.get('x-request-id'), null)
    assert.equal(lines.filter((line) => line.includes(LogEvent.UnhandledError)).length, 1)
  } finally {
    await app.close()
  }
})
