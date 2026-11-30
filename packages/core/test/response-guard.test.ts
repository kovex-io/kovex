import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createResponseGuard, ResponseMode } from '../src/app/contract/contract-guard.ts'
import { defaultReplyConverters, Reply } from '../src/context/reply.ts'
import { NullResponseGuard, type ResponseGuard } from '../src/context/response-guard.ts'
import { t } from '../src/index.ts'
import type { MatchedRoute } from '../src/routing/spec.ts'
import { HttpStatus } from '../src/support/http/status.ts'
import { createLogger } from '../src/support/logging/logger.ts'

const USER = t.Object({ id: t.String() })
const ROUTE: MatchedRoute = { method: 'GET', pattern: '/u', meta: { response: { [HttpStatus.Created]: USER } } }
const BARE: MatchedRoute = { method: 'GET', pattern: '/u', meta: {} }
const silent = createLogger({ level: 'silent' })

const GUARDS: readonly (readonly [string, ResponseGuard])[] = [
  ['the null guard', NullResponseGuard],
  ...Object.values(ResponseMode).map((mode) => [mode, createResponseGuard(mode, silent)] as const)
]

// The contract every ResponseGuard honours where no response is declared.
for (const [name, guard] of GUARDS) {
  test(`${name}: without a contract a returned value is a 200 and nothing is a 204`, () => {
    for (const route of [undefined, BARE]) {
      assert.equal(guard.returned(route, { any: 1 }, defaultReplyConverters).status, HttpStatus.OK)
      assert.equal(guard.returned(route, undefined, defaultReplyConverters).status, HttpStatus.NoContent)
    }
  })

  test(`${name}: without a contract a reply keeps the status it was given`, () => {
    const reply = guard.replied(BARE, HttpStatus.Accepted, { any: 1 }, defaultReplyConverters)
    assert.equal(reply.status, HttpStatus.Accepted)
    assert.equal(reply.body, '{"any":1}')
  })

  test(`${name}: a returned Reply is the reply that is sent`, () => {
    const built = new Reply(HttpStatus.Created, {}, 'x')
    assert.equal(guard.returned(ROUTE, built, defaultReplyConverters), built)
  })
}

test('a guard created for a mode sends a plain return with the single declared status; the null guard does not know it', () => {
  for (const mode of Object.values(ResponseMode)) {
    assert.equal(createResponseGuard(mode, silent).returned(ROUTE, { id: '1' }, defaultReplyConverters).status, HttpStatus.Created)
  }
  assert.equal(NullResponseGuard.returned(ROUTE, { id: '1' }, defaultReplyConverters).status, HttpStatus.OK)
})

test('a declared entry that is not a schema is not a contract entry', () => {
  const notASchema = { response: { [HttpStatus.OK]: 'a user' } }
  const guard = createResponseGuard(ResponseMode.Enforce, silent)
  const reply = guard.returned({ ...BARE, meta: notASchema }, { id: 1, extra: true }, defaultReplyConverters)
  assert.equal(reply.body, '{"id":1,"extra":true}')
})

test('ResponseMode is a public runtime value with enforce, strip and off', async () => {
  const mod = await import('../src/index.ts')
  assert.deepEqual(Reflect.get(mod, 'ResponseMode'), { Enforce: 'enforce', Strip: 'strip', Off: 'off' })
})
