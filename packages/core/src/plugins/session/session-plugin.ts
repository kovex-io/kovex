import type { Plugin } from '../../app/plugin.ts'
import type { KovexBuilder } from '../../app/builder.ts'
import { Phase } from '../../app/request/pipeline.ts'
import type { Ctx } from '../../context/ctx.ts'
import { appendHeader, type Reply } from '../../context/reply.ts'
import { Duration } from '../../support/text/units.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import type { Principal } from '../auth/index.ts'
import { assertValidCookieName, cookieOptionsFor, parseCookieHeader, serializeCookie, type CookieOptions } from '../cookies/cookie-header.ts'
import { CookieSigner } from '../cookies/cookie-signer.ts'
import { MemorySessionStore } from './memory-session-store.ts'
import { installCsrf } from './csrf.ts'
import { SessionError, SessionMessage } from './session-messages.ts'
import { SESSION_STATE_KEY, sessionOf } from './session-of.ts'
import type { SessionStore } from './session-store.ts'
import { CookieAction, CSRF_SESSION_KEY, PRINCIPAL_SESSION_KEY, RequestSession, SessionDefaults, randomToken, type CookieInstruction } from './session.ts'

export interface SessionConfig {
  /** Secrets that sign the session cookie, each at least 32 bytes. The first signs; all verify, so a secret can be rotated out. */
  secrets: readonly string[]
  /** Where sessions live. The default keeps up to 10,000 in memory, for one process and development: it is lost on restart, not shared between instances, and evicts anonymous sessions before signed-in ones. A shared store must bound anonymous sessions itself, for example with a shorter ttl. */
  store?: SessionStore
  /** Default `kovex.sid`. */
  cookieName?: string
  /** How long a session lives after it was last written. */
  ttlMs?: number
  /** Attributes of the session cookie, which is `HttpOnly`. */
  cookie?: Pick<CookieOptions, 'domain' | 'path' | 'secure' | 'sameSite'>
  /** Refuse an unsafe request that carries a session cookie but not the session's CSRF token. On by default. */
  csrf?: boolean
}

interface SessionSettings {
  readonly store: SessionStore
  readonly signer: CookieSigner
  readonly cookieName: string
  readonly ttlMs: number
  readonly cookieOptions: CookieOptions
}

const PLUGIN_NAME = 'session'

/** The session cookie name of each app the Session plugin is installed into, read by the session strategy. */
export const sessionCookieNames = new WeakMap<KovexBuilder, string>()

const newSessionId = (): string => randomToken(SessionDefaults.IdBytes)

function settingsFor(config: SessionConfig, dev: boolean, now: () => number): SessionSettings {
  const ttlMs = config.ttlMs ?? SessionDefaults.TtlMs
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1) throw new SessionError(SessionMessage.invalidTtl)
  const cookieName = config.cookieName ?? SessionDefaults.CookieName
  assertValidCookieName(cookieName)
  return {
    store: config.store ?? new MemorySessionStore({ now }),
    signer: new CookieSigner(config.secrets),
    cookieName,
    ttlMs,
    cookieOptions: cookieOptionsFor(dev, config.cookie)
  }
}

/** A cookie that is absent, unsigned, forged or names a session the store does not hold gives a new, empty session. */
async function loadSession(ctx: Ctx, settings: SessionSettings): Promise<RequestSession> {
  const signed = parseCookieHeader(ctx.headers[HttpHeader.Cookie]).get(settings.cookieName)
  const id = signed === undefined ? undefined : settings.signer.unsign(settings.cookieName, signed)
  if (id === undefined) return new RequestSession()
  const data = await settings.store.get(id)
  return data === undefined ? new RequestSession() : new RequestSession(id, data)
}

function applyCookie(reply: Reply, instruction: CookieInstruction, settings: SessionSettings): void {
  if (instruction.action === CookieAction.Keep) return
  const cookie = instruction.action === CookieAction.Clear
    ? serializeCookie(settings.cookieName, '', { ...settings.cookieOptions, maxAgeSeconds: 0 })
    : serializeCookie(settings.cookieName, settings.signer.sign(settings.cookieName, instruction.id), { ...settings.cookieOptions, maxAgeSeconds: Math.ceil(settings.ttlMs / Duration.Second) })
  appendHeader(reply, HttpHeader.SetCookie, cookie)
}

/**
 * Server-side sessions behind a signed cookie (`sessionOf(ctx)`). A changed session is saved after the handler ran,
 * and unsafe requests that carry the cookie are CSRF-checked unless `csrf: false`.
 */
export const Session: Plugin<SessionConfig> = {
  name: PLUGIN_NAME,
  install(app, config) {
    const settings = settingsFor(config, app.dev, () => app.runtime.now())
    sessionCookieNames.set(app, settings.cookieName)
    app.intercept(Phase.Setup, async (ctx, next) => {
      const session = await loadSession(ctx, settings)
      ctx.state[SESSION_STATE_KEY] = session
      const reply = await next()
      applyCookie(reply, await session.save(settings.store, settings.ttlMs, newSessionId), settings)
      return reply
    })
    if (config.csrf !== false) installCsrf(app)
  }
}

/**
 * Signs the caller in under a new session id, so an id known before the login is of no use afterwards. The CSRF token
 * of the old id is dropped too: the new session asks for its own.
 * A handler that logs in and then throws still has the login saved, and its error reply carries the cookie:
 * skipping the save on an error would fail open after a `logOut`.
 */
export function logIn(ctx: Ctx, principal: Principal): void {
  const session = sessionOf(ctx)
  session.beginLogin()
  session.delete(CSRF_SESSION_KEY)
  session.set(PRINCIPAL_SESSION_KEY, principal)
}

/** Deletes the request's session from the store and clears its cookie. */
export function logOut(ctx: Ctx): void {
  sessionOf(ctx).destroy()
}
