import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { constantTimeEqual, MIN_HMAC_SECRET_BYTES } from '../src/support/hmac.ts'

const CONSUMERS = ['../src/plugins/cookies/cookie-signer.ts', '../src/plugins/auth/jwt.ts']

test('constantTimeEqual of strings of different length is false', () => {
  assert.equal(constantTimeEqual('ab', 'abc'), false)
})

test('constantTimeEqual of equal strings is true and of different strings of one length is false', () => {
  assert.equal(constantTimeEqual('abc', 'abc'), true)
  assert.equal(constantTimeEqual('abc', 'abd'), false)
})

test('the minimum secret length is 32 bytes', () => {
  assert.equal(MIN_HMAC_SECRET_BYTES, 32)
})

for (const consumer of CONSUMERS) {
  test(`${consumer} takes the HMAC rule from support/hmac`, () => {
    const source = readFileSync(new URL(consumer, import.meta.url), 'utf8')
    assert.match(source, /support\/hmac\.ts/)
    assert.doesNotMatch(source, /timingSafeEqual/)
  })
}
