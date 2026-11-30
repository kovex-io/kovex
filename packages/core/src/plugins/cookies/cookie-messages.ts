import { MIN_HMAC_SECRET_BYTES } from '../../support/hmac.ts'

export class CookieError extends Error {}

export const CookieMessage = {
  invalidName: 'A cookie name must be an HTTP token: letters, digits and !#$%&\'*+-.^_`|~',
  unencodableValue: 'A cookie value must be well-formed Unicode text',
  invalidPath: 'A cookie Path must be printable ASCII without ";"',
  invalidDomain: 'A cookie Domain must be a host name',
  invalidSameSite: 'A cookie SameSite must be Strict, Lax or None',
  sameSiteNoneNeedsSecure: 'A cookie with SameSite=None must be Secure',
  invalidMaxAge: 'A cookie maxAgeSeconds must be a whole number',
  noSecrets: 'Signed cookies need the Cookies "secrets" option: install Cookies with at least one secret',
  secretTooShort: `Every cookie secret must be at least ${MIN_HMAC_SECRET_BYTES} bytes`,
  notInstalled: 'cookiesOf needs the Cookies plugin: app.install(Cookies)'
} as const
