import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CookieError, CookieSigner } from '../src/plugins/cookies/index.ts'

const NAME = 'sid'
const SECRET = 'a'.repeat(32)
const OLDER_SECRET = 'b'.repeat(32)
const UNKNOWN_SECRET = 'c'.repeat(32)
const SHORT_SECRET = 'd'.repeat(31)

test('a signed value unsigns with the same secrets', () => {
  const signer = new CookieSigner([SECRET])
  assert.equal(signer.unsign(NAME, signer.sign(NAME, 'value.with.dots')), 'value.with.dots')
})

test('a value signed under one name does not verify under another', () => {
  const signer = new CookieSigner([SECRET])
  assert.equal(signer.unsign('role', signer.sign('theme', 'admin')), undefined)
})

test('a value signed under a name verifies under that name', () => {
  const signer = new CookieSigner([SECRET])
  assert.equal(signer.unsign('theme', signer.sign('theme', 'admin')), 'admin')
})

test('a signed value is the value, a dot and a base64url signature', () => {
  assert.match(new CookieSigner([SECRET]).sign(NAME, 'v'), /^v\.[A-Za-z0-9_-]{43}$/)
})

test('a value signed with an older secret unsigns while that secret is listed', () => {
  const signed = new CookieSigner([OLDER_SECRET]).sign(NAME, 'v')
  assert.equal(new CookieSigner([SECRET, OLDER_SECRET]).unsign(NAME, signed), 'v')
})

test('the first secret signs', () => {
  const signed = new CookieSigner([SECRET, OLDER_SECRET]).sign(NAME, 'v')
  assert.equal(new CookieSigner([SECRET]).unsign(NAME, signed), 'v')
  assert.equal(new CookieSigner([OLDER_SECRET]).unsign(NAME, signed), undefined)
})

test('a value signed with an unknown secret unsigns to undefined', () => {
  const forged = new CookieSigner([UNKNOWN_SECRET]).sign(NAME, 'v')
  assert.equal(new CookieSigner([SECRET, OLDER_SECRET]).unsign(NAME, forged), undefined)
})

test('a value signed with a secret that is no longer listed unsigns to undefined', () => {
  const signed = new CookieSigner([OLDER_SECRET]).sign(NAME, 'v')
  assert.equal(new CookieSigner([SECRET]).unsign(NAME, signed), undefined)
})

test('a changed value or signature unsigns to undefined', () => {
  const signer = new CookieSigner([SECRET])
  const signed = signer.sign(NAME, 'admin=false')
  assert.equal(signer.unsign(NAME, signed.replace('false', 'true_')), undefined)
  assert.equal(signer.unsign(NAME, `${signed.slice(0, -1)}${signed.endsWith('A') ? 'B' : 'A'}`), undefined)
})

for (const malformed of ['', 'novalue', '.', 'v.', '.sig', 'v.short', 'v.' + 'A'.repeat(44), 'v.' + '='.repeat(43)]) {
  test(`the malformed value ${JSON.stringify(malformed)} unsigns to undefined`, () => {
    assert.equal(new CookieSigner([SECRET]).unsign(NAME, malformed), undefined)
  })
}

test('a secret shorter than 32 bytes is refused', () => {
  assert.throws(() => new CookieSigner([SHORT_SECRET]), CookieError)
  assert.throws(() => new CookieSigner([SECRET, SHORT_SECRET]), CookieError)
})

test('a secret is measured in bytes, not characters', () => {
  assert.doesNotThrow(() => new CookieSigner(['é'.repeat(16)]))
})

test('an empty secret list is refused', () => {
  assert.throws(() => new CookieSigner([]), CookieError)
})

test('the refusal of a secret does not print the secret', () => {
  assert.throws(() => new CookieSigner([SHORT_SECRET]), (error: Error) => !error.message.includes(SHORT_SECRET))
})

test('a name containing the name-value separator cannot sign or unsign', () => {
  const signer = new CookieSigner([SECRET])
  assert.throws(() => signer.sign('a=b', 'c'), CookieError)
  assert.throws(() => signer.unsign('a=b', 'c.signature'), CookieError)
})
