import { CookieError, CookieMessage } from './cookie-messages.ts'
import { mergeCookieOptions, parseCookieHeader, serializeCookie, type CookieOptions } from './cookie-header.ts'
import type { CookieSigner } from './cookie-signer.ts'

export interface CookieJarSettings {
  readonly defaults: CookieOptions
  readonly signer: CookieSigner | undefined
}

const DELETED_VALUE = ''
const DELETED_MAX_AGE_SECONDS = 0

/** The cookies of one request: reads what the browser sent and collects what the reply will set. */
export class CookieJar {
  readonly #header: string | undefined
  readonly #settings: CookieJarSettings
  readonly #pending: string[] = []
  #received: ReadonlyMap<string, string> | undefined

  constructor(header: string | undefined, settings: CookieJarSettings) {
    this.#header = header
    this.#settings = settings
  }

  /** Reads the request's `Cookie` header. It does not see a cookie set in this request: after `set`, `get` still returns the value the browser sent. */
  get(name: string): string | undefined {
    this.#received ??= parseCookieHeader(this.#header)
    return this.#received.get(name)
  }

  /** Reads and verifies a signed cookie from the request's `Cookie` header. It does not see a cookie set in this request. */
  getSigned(name: string): string | undefined {
    const signer = this.#settings.signer
    if (signer === undefined) throw new CookieError(CookieMessage.noSecrets)
    const signed = this.get(name)
    return signed === undefined ? undefined : signer.unsign(name, signed)
  }

  set(name: string, value: string, options: CookieOptions = {}): void {
    this.#pending.push(serializeCookie(name, value, mergeCookieOptions(this.#settings.defaults, options)))
  }

  setSigned(name: string, value: string, options: CookieOptions = {}): void {
    const signer = this.#settings.signer
    if (signer === undefined) throw new CookieError(CookieMessage.noSecrets)
    this.set(name, signer.sign(name, value), options)
  }

  delete(name: string, options: CookieOptions = {}): void {
    this.set(name, DELETED_VALUE, { ...options, maxAgeSeconds: DELETED_MAX_AGE_SECONDS })
  }

  pendingHeaders(): readonly string[] {
    return this.#pending
  }
}
