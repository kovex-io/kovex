import { randomBytes } from 'node:crypto'
import type { SessionData, SessionStore } from './session-store.ts'

const DEFAULT_TTL_MS = 86_400_000
const DEFAULT_MAX_SESSIONS = 10_000
const RANDOM_TOKEN_BYTES = 32
const TOKEN_ENCODING = 'base64url'

export const SessionDefaults = {
  CookieName: 'kovex.sid',
  TtlMs: DEFAULT_TTL_MS,
  MaxSessions: DEFAULT_MAX_SESSIONS,
  IdBytes: RANDOM_TOKEN_BYTES,
  CsrfTokenBytes: RANDOM_TOKEN_BYTES
} as const

/** Unguessable text of `bytes` random bytes: the one rule behind session ids and CSRF tokens. */
export const randomToken = (bytes: number): string => randomBytes(bytes).toString(TOKEN_ENCODING)

/** The session key under which `logIn` keeps the signed-in `Principal`. */
export const PRINCIPAL_SESSION_KEY = 'principal'

/** The session key under which `csrfTokenOf` keeps the session's CSRF token. */
export const CSRF_SESSION_KEY = 'csrf'

export const CookieAction = { Keep: 'keep', Issue: 'issue', Clear: 'clear' } as const

/** What the reply must do with the session cookie after the session was saved. */
export type CookieInstruction =
  | { readonly action: typeof CookieAction.Keep }
  | { readonly action: typeof CookieAction.Clear }
  | { readonly action: typeof CookieAction.Issue; readonly id: string }

const KEEP: CookieInstruction = { action: CookieAction.Keep }
const CLEAR: CookieInstruction = { action: CookieAction.Clear }

const SessionPhase = { Clean: 'clean', Changed: 'changed', Regenerated: 'regenerated', FreshLogin: 'fresh-login', Destroyed: 'destroyed' } as const
type SessionPhase = (typeof SessionPhase)[keyof typeof SessionPhase]

const AFTER_WRITE: Readonly<Record<SessionPhase, SessionPhase>> = {
  [SessionPhase.Clean]: SessionPhase.Changed,
  [SessionPhase.Changed]: SessionPhase.Changed,
  [SessionPhase.Regenerated]: SessionPhase.Regenerated,
  [SessionPhase.FreshLogin]: SessionPhase.FreshLogin,
  [SessionPhase.Destroyed]: SessionPhase.Destroyed
}

const AFTER_REGENERATE: Readonly<Record<SessionPhase, SessionPhase>> = {
  ...AFTER_WRITE,
  [SessionPhase.Clean]: SessionPhase.Regenerated,
  [SessionPhase.Changed]: SessionPhase.Regenerated
}

/** The session of one request. Changes are collected here and written once, by `save`, after the handler ran. */
export class RequestSession {
  readonly isNew: boolean
  readonly #id: string | undefined
  readonly #data: Map<string, unknown>
  #phase: SessionPhase = SessionPhase.Clean

  constructor(id?: string, data?: SessionData) {
    this.#id = id
    this.#data = new Map(Object.entries(data ?? {}))
    this.isNew = id === undefined
  }

  /** The value under `key` when it passes `isValue`; a missing or malformed value gives `undefined`. */
  get<T>(key: string, isValue: (value: unknown) => value is T): T | undefined {
    const value = this.#data.get(key)
    return isValue(value) ? value : undefined
  }

  set(key: string, value: unknown): void {
    this.#data.set(key, value)
    this.#phase = AFTER_WRITE[this.#phase]
  }

  delete(key: string): void {
    this.#data.delete(key)
    this.#phase = AFTER_WRITE[this.#phase]
  }

  /**
   * Gives the session a new id when it is saved and deletes the old id from the store. Call it when the caller's privileges change.
   * A session that was deleted meanwhile (by `logOut` in another request) is not brought back: the save clears the cookie.
   */
  regenerate(): void {
    this.#phase = AFTER_REGENERATE[this.#phase]
  }

  /**
   * @internal Not a supported API: call `logIn` instead.
   * Marks a login: the session is written under a new id even when its old id is gone, because a login is a new session, not a continuation.
   */
  beginLogin(): void {
    this.#phase = SessionPhase.FreshLogin
  }

  /** Deletes the session from the store and clears its cookie when it is saved. */
  destroy(): void {
    this.#phase = SessionPhase.Destroyed
    this.#data.clear()
  }

  /** @internal Called by the Session plugin after the handler ran. */
  async save(store: SessionStore, ttlMs: number, newId: () => string): Promise<CookieInstruction> {
    if (this.#phase === SessionPhase.Clean) return KEEP
    if (this.#phase === SessionPhase.Destroyed) return this.#clear(store)
    const data = Object.fromEntries(this.#data)
    if (this.#id === undefined || this.#phase === SessionPhase.FreshLogin) return this.#saveUnder(store, data, ttlMs, newId())
    if (this.#phase === SessionPhase.Regenerated) return this.#move(store, this.#id, data, ttlMs, newId())
    const stillThere = await store.replaceIfPresent(this.#id, data, ttlMs)
    return stillThere ? { action: CookieAction.Issue, id: this.#id } : CLEAR
  }

  async #move(store: SessionStore, oldId: string, data: SessionData, ttlMs: number, id: string): Promise<CookieInstruction> {
    const moved = await store.moveIfPresent(oldId, id, data, ttlMs)
    return moved ? { action: CookieAction.Issue, id } : CLEAR
  }

  async #saveUnder(store: SessionStore, data: SessionData, ttlMs: number, id: string): Promise<CookieInstruction> {
    await store.set(id, data, ttlMs)
    if (this.#id !== undefined) await store.delete(this.#id)
    return { action: CookieAction.Issue, id }
  }

  async #clear(store: SessionStore): Promise<CookieInstruction> {
    if (this.#id !== undefined) await store.delete(this.#id)
    return CLEAR
  }
}
