import { COOKIE_LIST_SEPARATOR, HTTP_TOKEN_PATTERN } from '../../http/protocol.ts'
import { ROOT_PATH } from '../../routing/path.ts'
import { CookieError, CookieMessage } from './cookie-messages.ts'

export const SameSite = { Strict: 'Strict', Lax: 'Lax', None: 'None' } as const
export type SameSite = (typeof SameSite)[keyof typeof SameSite]

export interface CookieOptions {
  path?: string
  domain?: string
  maxAgeSeconds?: number
  httpOnly?: boolean
  secure?: boolean
  sameSite?: SameSite
}

const CookieSyntax = {
  PairSeparator: ';',
  Assignment: '=',
  Quote: '"',
  HttpOnly: 'HttpOnly',
  Secure: 'Secure'
} as const

const AttributeName = { Path: 'Path', Domain: 'Domain', MaxAge: 'Max-Age', SameSite: 'SameSite' } as const

const FORBIDDEN_PATH_CHARACTER = /[^\x20-\x7e]|;/
const DOMAIN_PATTERN = /^\.?[A-Za-z0-9][A-Za-z0-9.-]*$/
const SAME_SITE_VALUES: readonly string[] = Object.values(SameSite)

/** Reads a `Cookie` request header. The first cookie of a name wins; a pair without "=" is skipped. */
export function parseCookieHeader(header: string | undefined): ReadonlyMap<string, string> {
  const cookies = new Map<string, string>()
  if (header === undefined) return cookies
  for (const pair of header.split(CookieSyntax.PairSeparator)) {
    const split = pair.indexOf(CookieSyntax.Assignment)
    if (split < 1) continue
    const name = pair.slice(0, split).trim()
    if (name !== '' && !cookies.has(name)) cookies.set(name, decodeValue(pair.slice(split + 1).trim()))
  }
  return cookies
}

function decodeValue(raw: string): string {
  const quoted = raw.length > 1 && raw.startsWith(CookieSyntax.Quote) && raw.endsWith(CookieSyntax.Quote)
  const unquoted = quoted ? raw.slice(1, -1) : raw
  try {
    return decodeURIComponent(unquoted)
  } catch {
    return unquoted
  }
}

function encodeValue(value: string): string {
  try {
    return encodeURIComponent(value)
  } catch (cause) {
    throw new CookieError(CookieMessage.unencodableValue, { cause })
  }
}

export function assertValidCookieName(name: string): void {
  if (!HTTP_TOKEN_PATTERN.test(name)) throw new CookieError(CookieMessage.invalidName)
}

export function assertValidOptions(options: CookieOptions): void {
  const { path, domain, maxAgeSeconds, sameSite, secure } = options
  if (path !== undefined && FORBIDDEN_PATH_CHARACTER.test(path)) throw new CookieError(CookieMessage.invalidPath)
  if (domain !== undefined && !DOMAIN_PATTERN.test(domain)) throw new CookieError(CookieMessage.invalidDomain)
  if (maxAgeSeconds !== undefined && !Number.isSafeInteger(maxAgeSeconds)) throw new CookieError(CookieMessage.invalidMaxAge)
  if (sameSite !== undefined && !SAME_SITE_VALUES.includes(sameSite)) throw new CookieError(CookieMessage.invalidSameSite)
  if (sameSite === SameSite.None && secure !== true) throw new CookieError(CookieMessage.sameSiteNoneNeedsSecure)
}

function attributesOf(options: CookieOptions): string[] {
  const attributes: string[] = []
  if (options.path !== undefined) attributes.push(`${AttributeName.Path}=${options.path}`)
  if (options.domain !== undefined) attributes.push(`${AttributeName.Domain}=${options.domain}`)
  if (options.maxAgeSeconds !== undefined) attributes.push(`${AttributeName.MaxAge}=${options.maxAgeSeconds}`)
  if (options.httpOnly === true) attributes.push(CookieSyntax.HttpOnly)
  if (options.secure === true) attributes.push(CookieSyntax.Secure)
  if (options.sameSite !== undefined) attributes.push(`${AttributeName.SameSite}=${options.sameSite}`)
  return attributes
}

/**
 * Writes one `Set-Cookie` value. The value is percent-encoded, so no byte of it can end the cookie or the header line;
 * a name or an attribute that could is refused with a CookieError.
 */
export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  assertValidCookieName(name)
  assertValidOptions(options)
  const pair = `${name}${CookieSyntax.Assignment}${encodeValue(value)}`
  return [pair, ...attributesOf(options)].join(COOKIE_LIST_SEPARATOR)
}

/** The attributes every cookie a plugin writes starts from. In development `secure` is off, so a cookie works over plain http on localhost. */
export const CookieDefaults = { path: ROOT_PATH, httpOnly: true, secure: true, sameSite: SameSite.Lax } as const

/** `override` wins attribute by attribute; an attribute given as `undefined` keeps the base value, so `secure: undefined` cannot switch Secure off. */
export function mergeCookieOptions(base: CookieOptions, override: CookieOptions | undefined): CookieOptions {
  return { ...base, ...Object.fromEntries(Object.entries(override ?? {}).filter(([, value]) => value !== undefined)) }
}

/** The options a plugin applies to every cookie it writes: the defaults for the mode, replaced by `overrides`, and checked. */
export function cookieOptionsFor(dev: boolean, overrides: CookieOptions | undefined): CookieOptions {
  const options = mergeCookieOptions({ ...CookieDefaults, secure: !dev }, overrides)
  assertValidOptions(options)
  return options
}
