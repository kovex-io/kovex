import { createHmac, createSecretKey, createVerify, type KeyObject } from 'node:crypto'
import type { Ctx } from '../../context/ctx.ts'
import { MIN_HMAC_SECRET_BYTES, constantTimeEqual } from '../../support/hmac.ts'
import { parseJsonSafely } from '../../support/schema/safe-json.ts'
import { systemRuntime, type Runtime } from '../../support/runtime/runtime.ts'
import { Duration } from '../../support/text/units.ts'
import { freezePrincipal, type AuthStrategy, type Principal } from './auth.ts'
import { bearerToken } from './bearer.ts'
import type { OpenApiSecurityScheme } from '../../openapi/document.ts'

export interface JwtOptions {
  /** Only these algorithms are accepted; the token's `alg` is never trusted on its own. */
  algorithms: readonly JwtAlgorithm[]
  /** A `KeyObject`, or a string used as the HMAC secret (only when every algorithm is HS256). */
  key: KeyObject | string
  /** When set, the `iss` claim must equal it. */
  issuer?: string
  /** When set, the `aud` claim must be or include it. */
  audience?: string
  /** Milliseconds since the epoch; injected so tests control time. Default: the system runtime's clock. */
  clock?: () => number
}

/** Thrown by `createJwtStrategy` when the key cannot serve every allowed algorithm. */
export class JwtConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'JwtConfigError'
  }
}

type Claims = Record<string, unknown>

const STRATEGY_NAME = 'jwt'
const JWT_SCHEME: OpenApiSecurityScheme = { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' }
const SEGMENT_COUNT = 3
const SEGMENT_SEPARATOR = '.'
const BASE64URL = /^[A-Za-z0-9_-]+$/
const CRITICAL_HEADER = 'crit'
const SECRET_KEY_TYPE = 'secret'
const HMAC_DIGEST = 'sha256'
const RSA_VERIFY_ALGORITHM = 'RSA-SHA256'
const EC_VERIFY_ALGORITHM = 'SHA256'
const IEEE_P1363 = 'ieee-p1363'
const P256_CURVE = 'prime256v1'
const RSA_KEY_TYPE = 'rsa'
const EC_KEY_TYPE = 'ec'
const KEY_MISMATCH_MESSAGE = 'Jwt: the key does not suit every allowed algorithm'
const Algorithm = { HS256: 'HS256', RS256: 'RS256', ES256: 'ES256' } as const
const SHORT_SECRET_MESSAGE = 'Jwt: an HMAC secret must be at least 32 bytes'

/** The signature algorithms a JWT strategy can accept. */
export type JwtAlgorithm = (typeof Algorithm)[keyof typeof Algorithm]

const TokenEncoding = { Segment: 'base64url', Text: 'utf8' } as const

const isClaims = (value: unknown): value is Claims => typeof value === 'object' && value !== null && !Array.isArray(value)

function decodeSegment(segment: string): Claims | undefined {
  if (!BASE64URL.test(segment)) return undefined
  try {
    const parsed: unknown = parseJsonSafely(Buffer.from(segment, TokenEncoding.Segment).toString(TokenEncoding.Text))
    return isClaims(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function hmacMatches(input: string, signature: Buffer, key: KeyObject): boolean {
  const expected = createHmac(HMAC_DIGEST, key).update(input).digest()
  return constantTimeEqual(expected.toString(TokenEncoding.Segment), signature.toString(TokenEncoding.Segment))
}

function rsaMatches(input: string, signature: Buffer, key: KeyObject): boolean {
  return createVerify(RSA_VERIFY_ALGORITHM).update(input).verify(key, signature)
}

function ecMatches(input: string, signature: Buffer, key: KeyObject): boolean {
  return createVerify(EC_VERIFY_ALGORITHM).update(input).verify({ key, dsaEncoding: IEEE_P1363 }, signature)
}

type SignatureCheck = (input: string, signature: Buffer, key: KeyObject) => boolean

const SIGNATURE_CHECKS: Readonly<Record<JwtAlgorithm, SignatureCheck>> = {
  [Algorithm.HS256]: hmacMatches,
  [Algorithm.RS256]: rsaMatches,
  [Algorithm.ES256]: ecMatches
}

function keyFits(algorithm: JwtAlgorithm, key: KeyObject): boolean {
  if (algorithm === Algorithm.HS256) return key.type === SECRET_KEY_TYPE
  if (key.type === SECRET_KEY_TYPE) return false
  if (algorithm === Algorithm.RS256) return key.asymmetricKeyType === RSA_KEY_TYPE
  return key.asymmetricKeyType === EC_KEY_TYPE && key.asymmetricKeyDetails?.namedCurve === P256_CURVE
}

function resolveKey(options: JwtOptions): KeyObject {
  if (typeof options.key === 'string' && Buffer.byteLength(options.key) < MIN_HMAC_SECRET_BYTES) {
    throw new JwtConfigError(SHORT_SECRET_MESSAGE)
  }
  const key = typeof options.key === 'string' ? createSecretKey(Buffer.from(options.key)) : options.key
  if (options.algorithms.length === 0 || !options.algorithms.every((algorithm) => keyFits(algorithm, key))) {
    throw new JwtConfigError(KEY_MISMATCH_MESSAGE)
  }
  return key
}

function decodeSignature(segment: string): Buffer | undefined {
  if (!BASE64URL.test(segment)) return undefined
  const signature = Buffer.from(segment, TokenEncoding.Segment)
  return signature.toString(TokenEncoding.Segment) === segment ? signature : undefined
}

function allowedAlgorithm(header: Claims, allowed: ReadonlySet<string>): JwtAlgorithm | undefined {
  const alg = header.alg
  if (Object.hasOwn(header, CRITICAL_HEADER) || typeof alg !== 'string' || !allowed.has(alg)) return undefined
  return Object.values(Algorithm).find((known) => known === alg)
}

function audienceMatches(aud: unknown, expected: string): boolean {
  return Array.isArray(aud) ? aud.includes(expected) : aud === expected
}

function timeValid(claims: Claims, nowSeconds: number): boolean {
  const { exp, nbf } = claims
  if (typeof exp !== 'number' || !(nowSeconds < exp)) return false
  return nbf === undefined || (typeof nbf === 'number' && nowSeconds >= nbf)
}

function claimsValid(claims: Claims, options: JwtOptions, nowSeconds: number): boolean {
  if (!timeValid(claims, nowSeconds)) return false
  if (options.issuer !== undefined && claims.iss !== options.issuer) return false
  return options.audience === undefined || audienceMatches(claims.aud, options.audience)
}

function principalOf(claims: Claims): Principal | undefined {
  const subject = claims.sub
  return typeof subject === 'string' && subject !== '' ? freezePrincipal({ subject, claims }) : undefined
}

function verifyToken(token: string, options: JwtOptions, key: KeyObject, nowSeconds: number): Principal | undefined {
  const segments = token.split(SEGMENT_SEPARATOR)
  if (segments.length !== SEGMENT_COUNT) return undefined
  const [headerPart = '', payloadPart = '', signaturePart = ''] = segments
  const header = decodeSegment(headerPart)
  const algorithm = header && allowedAlgorithm(header, new Set(options.algorithms))
  const signature = decodeSignature(signaturePart)
  if (!algorithm || !signature) return undefined
  if (!SIGNATURE_CHECKS[algorithm](`${headerPart}.${payloadPart}`, signature, key)) return undefined
  const claims = decodeSegment(payloadPart)
  return claims && claimsValid(claims, options, nowSeconds) ? principalOf(claims) : undefined
}

/** Verifies bearer JWTs signed with an allow-listed algorithm; pass `app.runtime` so expiry follows the app's clock. Never reads, logs or returns the token. */
export function createJwtStrategy(options: JwtOptions, runtime: Pick<Runtime, 'now'> = systemRuntime): AuthStrategy {
  const key = resolveKey(options)
  const clock = options.clock ?? runtime.now
  return {
    name: STRATEGY_NAME,
    scheme: JWT_SCHEME,
    authenticate(ctx: Ctx) {
      const token = bearerToken(ctx)
      if (token === undefined) return Promise.resolve(undefined)
      const nowSeconds = Math.floor(clock() / Duration.Second)
      return Promise.resolve(verifyToken(token, options, key, nowSeconds))
    }
  }
}
