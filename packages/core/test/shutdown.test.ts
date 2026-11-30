import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { Kovex, createLogger } from '../src/index.ts'

const quiet = createLogger({ level: 'silent' })
const mk = () => new Kovex({ logger: quiet, dev: false, handleSignals: false })
const connectable = (port: number) => new Promise<boolean>((resolve) => {
  const s = net.connect(port, '127.0.0.1')
  s.on('connect', () => { s.destroy(); resolve(true) })
  s.on('error', () => resolve(false))
})

test('in-flight request completes after close() and the connection is told to close', async () => {
  const app = mk()
  app.get('/slow', async () => { await new Promise((r) => setTimeout(r, 200)); return 'done' })
  const { port } = await app.listen(0)
  const inflight = fetch(`http://127.0.0.1:${port}/slow`)
  await new Promise((r) => setTimeout(r, 50))
  const closing = app.close()
  const res = await inflight
  assert.equal(res.status, 200)
  assert.equal(await res.text(), 'done')
  assert.equal(res.headers.get('connection'), 'close')
  await closing
})

test('new connections are refused once close() has been called', async () => {
  const app = mk()
  app.get('/slow', async () => { await new Promise((r) => setTimeout(r, 150)); return 'x' })
  const { port } = await app.listen(0)
  const inflight = fetch(`http://127.0.0.1:${port}/slow`)
  await new Promise((r) => setTimeout(r, 30))
  const closing = app.close()
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(await connectable(port), false)
  await inflight
  await closing
})

test('close() is idempotent', async () => {
  const app = mk()
  app.get('/', () => 'x')
  await app.listen(0)
  const a = app.close()
  const b = app.close()
  assert.equal(a, b)
  await Promise.all([a, b])
  await app.close()
})

test('idle keep-alive sockets do not hold close() open', async () => {
  const app = mk()
  app.get('/', () => 'x')
  const { port } = await app.listen(0)
  const sock = net.connect(port, '127.0.0.1')
  await new Promise((r) => sock.on('connect', r))
  sock.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n')
  await new Promise((r) => sock.once('data', r))
  const t0 = Date.now()
  await app.close()
  assert.ok(Date.now() - t0 < 500, `close took ${Date.now() - t0}ms`)
  sock.destroy()
})

test('close() before listen() resolves', async () => {
  await mk().close()
})
