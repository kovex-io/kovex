import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:net'
import { getEventListeners } from 'node:events'
import { isPortFree, findFreePort, canBind, type BindProbe } from '../src/dev/port-availability.ts'
import { PROBE_HOSTS } from '../src/dev/constants.ts'

const IPV4_LOOPBACK = '127.0.0.1'
const SHORT_PROBE_MS = 10
const UNUSED_PORT = 0

function listen(host: string, wanted = 0): Promise<{ server: Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = createServer()
    server.once('error', reject)
    server.listen(wanted, host, () => {
      const address = server.address()
      if (address === null || typeof address === 'string') return reject(new Error('no port'))
      resolve({ server, port: address.port })
    })
  })
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

describe('port availability', () => {
  test('a port held on the IPv4 loopback is not free, even though localhost may resolve elsewhere', async () => {
    const { server, port } = await listen(IPV4_LOOPBACK)
    try {
      assert.equal(await isPortFree(PROBE_HOSTS)(port), false)
    } finally {
      await close(server)
    }
  })

  test('a port nobody holds is free', async () => {
    const { server, port } = await listen(IPV4_LOOPBACK)
    await close(server)
    assert.equal(await isPortFree(PROBE_HOSTS)(port), true)
  })

  test('findFreePort returns the first free port at or after the start', async () => {
    const taken = await listen(IPV4_LOOPBACK)
    try {
      const found = await findFreePort(taken.port, isPortFree(PROBE_HOSTS), 5)
      assert.notEqual(found, taken.port)
      assert.ok(found !== undefined && found > taken.port)
    } finally {
      await close(taken.server)
    }
  })

  test('findFreePort gives up after the scan limit', async () => {
    assert.equal(await findFreePort(1, async () => false, 3), undefined)
  })
})

describe('the probe is time-boxed', () => {
  test('a probe that never answers is aborted and resolves as not free after the timeout', async () => {
    let seen: AbortSignal | undefined
    const neverAnswers: BindProbe = (_port, _host, signal) => {
      seen = signal
      return new Promise<boolean>((resolve) => signal.addEventListener('abort', () => resolve(false)))
    }
    const probe = isPortFree(['127.0.0.1'], neverAnswers, SHORT_PROBE_MS)
    const keepEventLoopAlive = setInterval(() => {}, SHORT_PROBE_MS)
    try {
      assert.equal(await probe(UNUSED_PORT), false)
    } finally {
      clearInterval(keepEventLoopAlive)
    }
    assert.equal(seen?.aborted, true)
  })

  test('the real probe closes its server on timeout, so the port can be bound again', async () => {
    const { server, port } = await listen(IPV4_LOOPBACK)
    await close(server)
    const timeout = new AbortController()
    const probe = canBind(port, IPV4_LOOPBACK, timeout.signal)
    timeout.abort()
    assert.equal(await probe, false)
    const again = await listen(IPV4_LOOPBACK, port)
    await close(again.server)
  })

  test('aborting the signal after a successful probe changes nothing', async () => {
    const { server, port } = await listen(IPV4_LOOPBACK)
    await close(server)
    const timeout = new AbortController()
    assert.equal(await canBind(port, IPV4_LOOPBACK, timeout.signal), true)
    assert.equal(getEventListeners(timeout.signal, 'abort').length, 0)
    assert.doesNotThrow(() => timeout.abort())
    const again = await listen(IPV4_LOOPBACK, port)
    await close(again.server)
  })
})
