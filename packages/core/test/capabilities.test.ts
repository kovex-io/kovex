import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { Capability, missingCapabilities } from '../src/app/capabilities.ts'
import { Kovex } from '../src/app/app.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { route } from '../src/routing/spec.ts'
import type { TransportFactory } from '../src/http/transport.ts'
import { first, present } from '../../../test-support/values.ts'

const listing = (method: string, pattern: string, meta: Record<string, unknown>) => ({ method, pattern, meta: { ...meta } })
const body = Type.Object({ name: Type.String() })
const none = new Set<Capability>()
const both = new Set<Capability>([Capability.BodyParsing, Capability.Validation])

test('a body schema needs body parsing and validation', () => {
  const messages = missingCapabilities([listing('POST', '/x', { body })], none)
  assert.equal(messages.length, 2)
  assert.match(first(messages), /POST \/x declares a body schema but nothing provides "body-parsing"/)
  assert.match(present(messages[1]), /POST \/x declares a body schema but nothing provides "validation"/)
})

test('query and params schemas need validation only', () => {
  const messages = missingCapabilities([listing('GET', '/a/:id', { query: body, params: body })], none)
  assert.equal(messages.length, 2)
  assert.match(first(messages), /declares a query schema/)
  assert.match(present(messages[1]), /declares a params schema/)
  assert.deepEqual(missingCapabilities([listing('GET', '/a', { query: body })], new Set([Capability.Validation])), [])
})

test('nothing is reported when routes have no schemas or everything is provided', () => {
  assert.deepEqual(missingCapabilities([listing('GET', '/a', { summary: 'x' })], none), [])
  assert.deepEqual(missingCapabilities([listing('POST', '/a', { body })], both), [])
})

test('every offending route is reported, in registration order', () => {
  const messages = missingCapabilities([listing('GET', '/first', { query: body }), listing('POST', '/second', { params: body })], none)
  assert.match(first(messages), /\/first/)
  assert.match(present(messages[1]), /\/second/)
})

const quiet = (transport?: TransportFactory) => new Kovex({ logger: createLogger({ level: 'silent' }), handleSignals: false, ...(transport && { transport }) })

test('listen() refuses to start when a declared schema has no plugin to enforce it', async () => {
  let transportsBuilt = 0
  const app = quiet(() => { transportsBuilt++; return { listen: async () => ({ port: 1, address: 'x' }), close: async () => {} } })
  app.post('/x', route({ body }), () => 'ok')
  await assert.rejects(app.listen(0), /POST \/x declares a body schema/)
  assert.equal(transportsBuilt, 0)
})

test('provide() satisfies the requirement and is idempotent', async () => {
  const app = quiet(() => ({ listen: async () => ({ port: 1, address: 'x' }), close: async () => {} }))
  app.provide(Capability.BodyParsing).provide(Capability.BodyParsing).provide(Capability.Validation)
  app.post('/x', route({ body }), () => 'ok')
  await app.listen(0)
  await app.close()
})

test('a route that requires auth needs the auth capability', () => {
  const messages = missingCapabilities([listing('GET', '/me', { auth: true })], none)
  assert.deepEqual(messages, ['GET /me requires auth but nothing provides "auth" (install Auth, or call app.provide(Capability.Auth) when your own interceptor enforces it)'])
})

test('a route with auth false or absent needs no auth capability', () => {
  assert.deepEqual(missingCapabilities([listing('GET', '/a', { auth: false }), listing('GET', '/b', {})], none), [])
  assert.deepEqual(missingCapabilities([listing('GET', '/me', { auth: true })], new Set([Capability.Auth])), [])
})
