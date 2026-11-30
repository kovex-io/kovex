import type { Plugin } from '../../app/plugin.ts'
import { Phase } from '../../app/request/pipeline.ts'
import type { Ctx } from '../../context/ctx.ts'
import { appendHeader } from '../../context/reply.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { cookieOptionsFor, type CookieOptions } from './cookie-header.ts'
import { CookieJar } from './cookie-jar.ts'
import { CookieError, CookieMessage } from './cookie-messages.ts'
import { CookieSigner } from './cookie-signer.ts'

export interface CookiesConfig {
  /** Secrets for signed cookies, each at least 32 bytes. The first signs; all verify, so a secret can be rotated out. */
  secrets?: readonly string[]
  /** Replaces single attributes of the defaults: `Path=/; HttpOnly; SameSite=Lax`, and `Secure` outside development. */
  defaults?: CookieOptions
}

const PLUGIN_NAME = 'cookies'
const COOKIES_STATE_KEY = 'cookies'

/** Gives each request a `CookieJar` (`cookiesOf(ctx)`) and writes the cookies it sets onto the reply. */
export const Cookies: Plugin<CookiesConfig | void> = {
  name: PLUGIN_NAME,
  install(app, config) {
    const signer = config?.secrets === undefined ? undefined : new CookieSigner(config.secrets)
    const settings = { defaults: cookieOptionsFor(app.dev, config?.defaults), signer }
    app.intercept(Phase.Setup, async (ctx, next) => {
      const jar = new CookieJar(ctx.headers[HttpHeader.Cookie], settings)
      ctx.state[COOKIES_STATE_KEY] = jar
      const reply = await next()
      for (const header of jar.pendingHeaders()) appendHeader(reply, HttpHeader.SetCookie, header)
      return reply
    })
  }
}

/** The cookies of this request. Throws a CookieError when the Cookies plugin is not installed. */
export function cookiesOf(ctx: Ctx): CookieJar {
  const jar = ctx.state[COOKIES_STATE_KEY]
  if (!(jar instanceof CookieJar)) throw new CookieError(CookieMessage.notInstalled)
  return jar
}
