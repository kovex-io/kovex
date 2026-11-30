import { test } from 'node:test'
import assert from 'node:assert/strict'
import { KovexHttpServer } from '../src/server/server.ts'
import type { Transport, TransportFactory } from '../src/http/transport.ts'
import { bodyStorageFailureContract, transportContract } from './helpers/transport-contract.ts'

test('KovexHttpServer is usable as a Transport', async () => {
  const factory: TransportFactory = (handler, bodyLimitFor) => new KovexHttpServer({ handler, bodyLimitFor })
  const t: Transport = factory((_req, res) => res.send(200, {}, 'ok'), () => undefined)
  const { port, address } = await t.listen(0, '127.0.0.1')
  assert.ok(port > 0)
  assert.equal(address, '127.0.0.1')
  const r = await fetch(`http://127.0.0.1:${port}/`)
  assert.equal(await r.text(), 'ok')
  await t.close()
})

transportContract('KovexHttpServer', (handler, bodyLimitFor) => new KovexHttpServer({ handler, bodyLimitFor }))
bodyStorageFailureContract('KovexHttpServer', (handler, onError) => new KovexHttpServer({ handler, onError }))
