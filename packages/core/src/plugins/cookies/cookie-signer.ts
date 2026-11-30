import { createHmac } from 'node:crypto'
import { Encoding } from '../../support/text/encoding.ts'
import { MIN_HMAC_SECRET_BYTES, constantTimeEqual } from '../../support/hmac.ts'
import { assertValidCookieName } from './cookie-header.ts'
import { CookieError, CookieMessage } from './cookie-messages.ts'

const SignatureFormat = { Algorithm: 'sha256', Digest: 'base64url', Separator: '.', NameValueSeparator: '=' } as const

/** Signs a cookie value with HMAC-SHA256 over the cookie's name and value, so a signed value is no use under another name. The first secret signs and every secret verifies, so a secret can be rotated. */
export class CookieSigner {
  readonly #signingSecret: string
  readonly #secrets: readonly string[]

  constructor(secrets: readonly string[]) {
    const [first] = secrets
    if (first === undefined) throw new CookieError(CookieMessage.noSecrets)
    if (secrets.some((secret) => Buffer.byteLength(secret, Encoding.Utf8) < MIN_HMAC_SECRET_BYTES)) throw new CookieError(CookieMessage.secretTooShort)
    this.#signingSecret = first
    this.#secrets = [...secrets]
  }

  sign(name: string, value: string): string {
    assertValidCookieName(name)
    return `${value}${SignatureFormat.Separator}${signatureOf(this.#signingSecret, name, value)}`
  }

  unsign(name: string, signed: string): string | undefined {
    assertValidCookieName(name)
    const split = signed.lastIndexOf(SignatureFormat.Separator)
    if (split < 0) return undefined
    const value = signed.slice(0, split)
    const signature = signed.slice(split + 1)
    return this.#secrets.some((secret) => constantTimeEqual(signatureOf(secret, name, value), signature)) ? value : undefined
  }
}

function signatureOf(secret: string, name: string, value: string): string {
  return createHmac(SignatureFormat.Algorithm, secret).update(`${name}${SignatureFormat.NameValueSeparator}${value}`).digest(SignatureFormat.Digest)
}
