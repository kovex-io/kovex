import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHttpDate } from '../src/server/http-date.ts'
import { KovexHttpServer } from '../src/server/server.ts'

const START_MS = 1_700_000_000_000
const START_DATE = 'Tue, 14 Nov 2023 22:13:20 GMT'
const NEXT_SECOND_DATE = 'Tue, 14 Nov 2023 22:13:21 GMT'

test('the date changes only when the second changes', () => {
  let now = START_MS
  const httpDate = createHttpDate(() => now)
  assert.equal(httpDate(), START_DATE)
  assert.equal(httpDate(), START_DATE)
  now = START_MS + 999
  assert.equal(httpDate(), START_DATE)
  now = START_MS + 1000
  assert.equal(httpDate(), NEXT_SECOND_DATE)
})

test('two instances do not share a cache', () => {
  const early = createHttpDate(() => START_MS)
  const late = createHttpDate(() => START_MS + 1000)
  assert.equal(early(), START_DATE)
  assert.equal(late(), NEXT_SECOND_DATE)
  assert.equal(early(), START_DATE)
})

test('a server stamps responses with the date of its injected clock', async () => {
  const server = new KovexHttpServer({ handler: (_req, res) => { res.send(200, undefined, 'ok') }, now: () => START_MS })
  const { port } = await server.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`)
    assert.equal(response.headers.get('date'), START_DATE)
    await response.text()
  } finally {
    await server.close()
  }
})
