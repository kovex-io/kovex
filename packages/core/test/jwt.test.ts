import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, createSecretKey, createSign, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { Ctx } from '../src/context/ctx.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import type { AuthStrategy } from '../src/plugins/auth/auth.ts'
import { systemRuntime } from '../src/support/runtime/runtime.ts'
import { JwtConfigError, createJwtStrategy } from '../src/plugins/auth/jwt.ts'

const NOW_SECONDS = 1_700_000_000
const HOUR = 3600
const SECRET = 'a-secret-that-is-long-enough-for-hs256'
const ISSUER = 'https://issuer.example'
const AUDIENCE = 'kovex-api'
const log = createLogger({ level: 'silent' })

type Claims = Record<string, unknown>
const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
const goodClaims = (): Claims => ({ sub: 'user-1', iss: ISSUER, aud: AUDIENCE, exp: NOW_SECONDS + HOUR, role: 'admin' })

function hs256(header: Claims, claims: Claims, secret = SECRET): string {
  const input = `${b64(header)}.${b64(claims)}`
  return `${input}.${createHmac('sha256', secret).update(input).digest('base64url')}`
}
const signed = (claims: Claims = goodClaims()): string => hs256({ alg: 'HS256', typ: 'JWT' }, claims)

function ctxWith(token: string | undefined): Ctx {
  const headers: Record<string, string> = Object.create(null)
  headers.host = 'x'
  if (token !== undefined) headers.authorization = `Bearer ${token}`
  const raw = { method: 'GET', target: '/', version: 1 as const, headers, keepAlive: true, expectContinue: false,
    hasBody: false, body: Buffer.alloc(0), remoteAddress: '127.0.0.1' }
  return new Ctx(raw, Object.create(null), log)
}

const strategy = (extra: Partial<Parameters<typeof createJwtStrategy>[0]> = {}): AuthStrategy =>
  createJwtStrategy({ algorithms: ['HS256'], key: SECRET, issuer: ISSUER, audience: AUDIENCE, clock: () => NOW_SECONDS * 1000, ...extra })

const accepts = async (s: AuthStrategy, token: string): Promise<boolean> => (await s.authenticate(ctxWith(token))) !== undefined

test('a valid HS256 token yields a principal with its subject and claims', async () => {
  const principal = await strategy().authenticate(ctxWith(signed()))
  assert.equal(principal?.subject, 'user-1')
  assert.equal(principal?.claims.role, 'admin')
})

test('a nested JWT claim cannot be changed by a handler, and the next request is unaffected', async () => {
  const token = signed({ ...goodClaims(), org: { id: 'acme' } })
  const first = await strategy().authenticate(ctxWith(token))
  const org = first?.claims.org
  assert.ok(typeof org === 'object' && org !== null)
  assert.throws(() => Object.assign(org, { id: 'evil' }), TypeError)
  const second = await strategy().authenticate(ctxWith(token))
  assert.deepEqual(second?.claims.org, { id: 'acme' })
})

test('no Authorization header, or a non-bearer scheme, yields no principal', async () => {
  assert.equal(await strategy().authenticate(ctxWith(undefined)), undefined)
  const basic = ctxWith(undefined)
  basic.headers.authorization = 'Basic abc'
  assert.equal(await strategy().authenticate(basic), undefined)
})

test('alg none is rejected even with an empty signature', async () => {
  const token = `${b64({ alg: 'none' })}.${b64(goodClaims())}.`
  assert.equal(await accepts(strategy(), token), false)
  assert.equal(await accepts(strategy(), `${b64({ alg: 'None' })}.${b64(goodClaims())}.`), false)
})

test('an algorithm outside the allow-list is rejected', async () => {
  assert.equal(await accepts(strategy(), hs256({ alg: 'HS384' }, goodClaims())), false)
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const onlyRs = createJwtStrategy({ algorithms: ['RS256'], key: rsa.publicKey, clock: () => NOW_SECONDS * 1000 })
  assert.equal(await accepts(onlyRs, signed()), false)
})

test('expired, not-yet-valid, wrong-issuer and wrong-audience tokens are rejected', async () => {
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), exp: NOW_SECONDS })), false)
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), nbf: NOW_SECONDS + 1 })), false)
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), iss: 'https://evil.example' })), false)
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), aud: 'other' })), false)
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), aud: undefined })), false)
})

test('nbf in the past and an audience list containing the audience are accepted', async () => {
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), nbf: NOW_SECONDS, aud: ['x', AUDIENCE] })), true)
})

test('a token without exp or without sub is rejected', async () => {
  const { exp: _exp, ...noExp } = goodClaims()
  const { sub: _sub, ...noSub } = goodClaims()
  assert.equal(await accepts(strategy(), signed(noExp)), false)
  assert.equal(await accepts(strategy(), signed(noSub)), false)
})

test('a tampered payload is rejected', async () => {
  const [header, , signature] = signed().split('.')
  const forged = `${header}.${b64({ ...goodClaims(), role: 'root' })}.${signature}`
  assert.equal(await accepts(strategy(), forged), false)
})

test('malformed tokens are rejected without throwing', async () => {
  for (const token of ['', 'a.b', 'a.b.c.d', '!!!.???.***', `${b64('str')}.${b64({})}.sig`, `${b64({ alg: 'HS256' })}.${Buffer.from('{').toString('base64url')}.sig`]) {
    assert.equal(await accepts(strategy(), token), false, token)
  }
})

test('RS256 and ES256 tokens verify against the public key and fail for another key', async () => {
  for (const [alg, type, signOptions] of [['RS256', 'rsa', {}], ['ES256', 'ec', { dsaEncoding: 'ieee-p1363' as const }]] as const) {
    const pair = type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const other = type === 'rsa' ? generateKeyPairSync('rsa', { modulusLength: 2048 }) : generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    const input = `${b64({ alg })}.${b64(goodClaims())}`
    const sign = (key: KeyObject): string => `${input}.${createSign('SHA256').update(input).sign({ key, ...signOptions }).toString('base64url')}`
    const verifier = createJwtStrategy({ algorithms: [alg], key: pair.publicKey, clock: () => NOW_SECONDS * 1000 })
    assert.equal(await accepts(verifier, sign(pair.privateKey)), true, alg)
    assert.equal(await accepts(verifier, sign(other.privateKey)), false, alg)
  }
})

test('a public key cannot be used as an HMAC secret (key confusion)', async () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const pem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const forged = hs256({ alg: 'HS256' }, goodClaims(), pem)
  const verifier = createJwtStrategy({ algorithms: ['RS256'], key: pair.publicKey, clock: () => NOW_SECONDS * 1000 })
  assert.equal(await accepts(verifier, forged), false)
  assert.throws(() => createJwtStrategy({ algorithms: ['HS256'], key: pair.publicKey }))
  assert.throws(() => createJwtStrategy({ algorithms: ['HS256', 'RS256'], key: SECRET }))
  assert.throws(() => createJwtStrategy({ algorithms: ['RS256'], key: createSecretKey(Buffer.from(SECRET)) }))
})

test('an empty or short HMAC secret is rejected; 32 bytes is accepted', () => {
  const make = (key: string) => (): AuthStrategy => createJwtStrategy({ algorithms: ['HS256'], key })
  assert.throws(make(''), JwtConfigError)
  assert.throws(make('a'.repeat(31)), JwtConfigError)
  assert.throws(make('\u00e9'.repeat(15)), JwtConfigError) // 30 bytes in 15 characters
  assert.doesNotThrow(make('a'.repeat(32)))
  assert.doesNotThrow(make('\u00e9'.repeat(16))) // 32 bytes in 16 characters
})

test('a non-string sub, and a wrong-typed nbf, are rejected', async () => {
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), sub: 123 })), false)
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), nbf: '0' })), false)
  assert.equal(await accepts(strategy(), signed({ ...goodClaims(), nbf: null })), false)
})

test('without options.clock, expiry follows the clock of the runtime it is given', async () => {
  let nowMs = NOW_SECONDS * 1000
  const followed = createJwtStrategy({ algorithms: ['HS256'], key: SECRET, issuer: ISSUER, audience: AUDIENCE }, { ...systemRuntime, now: () => nowMs })
  assert.equal(await accepts(followed, signed()), true)
  nowMs += (HOUR + 1) * 1000
  assert.equal(await accepts(followed, signed()), false)
})

const BASE64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
const NON_SIGNIFICANT_BIT = 1

test('a token whose header has crit is refused', async () => {
  assert.equal(await accepts(strategy(), hs256({ alg: 'HS256', crit: ['exp'], exp: NOW_SECONDS }, goodClaims())), false)
  assert.equal(await accepts(strategy(), hs256({ alg: 'HS256', crit: [] }, goodClaims())), false)
})

test('a token whose last signature character is another encoding of the same bytes is refused', async () => {
  const token = signed()
  assert.equal(await accepts(strategy(), token), true)
  const last = token.at(-1) ?? ''
  const variant = BASE64URL_ALPHABET[BASE64URL_ALPHABET.indexOf(last) ^ NON_SIGNIFICANT_BIT]
  const sibling = `${token.slice(0, -1)}${variant}`
  assert.deepEqual(Buffer.from(sibling.split('.')[2] ?? '', 'base64url'), Buffer.from(token.split('.')[2] ?? '', 'base64url'))
  assert.equal(await accepts(strategy(), sibling), false)
})

test('a signed token whose header carries a __proto__ key is an invalid token and pollutes nothing', async () => {
  const header: Claims = { alg: 'HS256', typ: 'JWT', ['__proto__']: { polluted: true } }
  assert.equal(await accepts(strategy(), hs256(header, goodClaims())), false)
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false)
})
