import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { Reply } from '../src/context/reply.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { HttpStatus } from '../src/support/http/status.ts'
import type { Transport } from '../src/http/transport.ts'
import { first, ofWrongType } from '../../../test-support/values.ts'

const ADDRESS = { port: 1, address: '127.0.0.1' }

interface SlowTransport {
  transport: Transport
  finishListening(): void
  closed(): number
}

function slowTransport(): SlowTransport {
  let closed = 0
  let finishListening = (): void => {}
  const listening = new Promise<typeof ADDRESS>((resolve) => { finishListening = () => resolve(ADDRESS) })
  const transport: Transport = { listen: () => listening, close: async () => { closed++ } }
  return { transport, finishListening, closed: () => closed }
}

const appOn = (transports: Transport[]): Kovex => {
  let next = 0
  return new Kovex({
    logger: createLogger({ level: 'silent' }), handleSignals: false, banner: false,
    transport: () => transports[next++] ?? first(transports)
  })
}

test('close() while listen() is pending closes the transport once it has bound', async () => {
  const slow = slowTransport()
  const app = appOn([slow.transport])
  const listening = app.listen(0)
  await app.close()
  slow.finishListening()
  await assert.rejects(listening, /Kovex is closed/)
  assert.equal(slow.closed(), 1)
  assert.equal(app.started, false)
})

test('a second listen() while the first is pending is refused', async () => {
  const first = slowTransport()
  const second = slowTransport()
  const app = appOn([first.transport, second.transport])
  const listening = app.listen(0)
  await assert.rejects(app.listen(0), /already listening/)
  first.finishListening()
  await listening
  await app.close()
  assert.equal(first.closed(), 1)
  assert.equal(second.closed(), 0)
})

test('server.onError receives the error behind a response the default transport could not send', async () => {
  const seen: unknown[] = []
  const app = new Kovex({
    logger: createLogger({ level: 'silent' }), handleSignals: false, banner: false,
    server: { onError: (err) => { seen.push(err) } }
  })
  app.get('/bad', () => new Reply(HttpStatus.OK, { 'x-bad': 'a\nb' }, 'x'))
  const { port } = await app.listen(0)
  try {
    const response = await fetch(`http://127.0.0.1:${port}/bad`)
    assert.equal(response.status, HttpStatus.InternalServerError)
    assert.equal(seen.length, 1)
  } finally {
    await app.close()
  }
})

test('a configuration call after close() says the app is closed', async () => {
  const app = new Kovex()
  await app.close()
  assert.throws(() => app.get('/late', () => 'x'), { message: 'Kovex is closed; create a new app' })
})

test('a configuration call after handler() still names handler() and listen()', () => {
  const app = new Kovex()
  app.handler()
  assert.throws(() => app.get('/late', () => 'x'), { message: 'Cannot modify Kovex after handler() or listen()' })
})

const NOT_A_REPLY: unknown = null
const FAKE_REPLY: unknown = { status: 200, headers: {}, body: 'fake' }

for (const [label, converted] of [['null', NOT_A_REPLY], ['a reply-shaped object', FAKE_REPLY]] as const) {
  test(`a reply converter returning ${label} is a 500 with x-request-id, with no interceptor installed`, async () => {
    const app = new Kovex({ logger: createLogger({ level: 'silent' }), replyConverters: [() => ofWrongType<Reply>(converted)] })
    app.get('/', () => 'x')
    const { port } = await app.listen(0, '127.0.0.1')
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`)
      assert.equal(response.status, HttpStatus.InternalServerError)
      assert.notEqual(response.headers.get('x-request-id'), null)
    } finally {
      await app.close()
    }
  })
}

test('onShutdown on a closed app is refused, since the listener would never run', async () => {
  const app = appOn([slowTransport().transport])
  await app.close()
  assert.throws(() => app.onShutdown(() => {}), /closed/i)
})

test('onShutdown after the app is listening is accepted and runs on close', async () => {
  const slow = slowTransport()
  const app = appOn([slow.transport])
  const listening = app.listen(0)
  slow.finishListening()
  await listening
  let ran = 0
  app.onShutdown(() => { ran++ })
  await app.close()
  assert.equal(ran, 1)
})

test('registerDocs after the configuration is frozen is refused', () => {
  const app = appOn([slowTransport().transport])
  app.handler()
  assert.throws(() => app.registerDocs({ title: 't', version: '1' }), /Cannot modify Kovex/)
})

const HANDLER_DEPS_FAILURE = 'reply converters could not be read'
const FROZEN_MESSAGE = /Cannot modify Kovex after handler\(\) or listen\(\)/

test('an app whose handler cannot be built is still frozen, because the checks passed', () => {
  const app = new Kovex({
    logger: createLogger({ level: 'silent' }),
    get replyConverters(): never { throw new Error(HANDLER_DEPS_FAILURE) }
  })
  assert.throws(() => app.handler(), new RegExp(HANDLER_DEPS_FAILURE))
  assert.throws(() => app.get('/late', () => ''), FROZEN_MESSAGE)
})
