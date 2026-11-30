import { systemRuntime } from '../../support/runtime/runtime.ts'
import { SessionMessage } from './session-messages.ts'
import { PRINCIPAL_SESSION_KEY, SessionDefaults } from './session.ts'
import type { SessionData, SessionStore } from './session-store.ts'

export interface MemorySessionStoreOptions {
  maxSessions?: number
  now?: () => number
}

interface StoredSession {
  readonly data: SessionData
  readonly expiresAt: number
}

/**
 * Sessions in two `Map`s ordered by use, anonymous and signed-in. It stores and returns copies, so a value behaves as it will in a store that serialises.
 * When full, the least recently used anonymous session is evicted, and a signed-in one only when no anonymous one is left,
 * so memory is bounded however many clients ask for sessions and a flood of anonymous visitors cannot push out signed-in users.
 */
export class MemorySessionStore implements SessionStore {
  readonly #anonymous = new Map<string, StoredSession>()
  readonly #signedIn = new Map<string, StoredSession>()
  readonly #maxSessions: number
  readonly #now: () => number

  constructor(options: MemorySessionStoreOptions = {}) {
    const maxSessions = options.maxSessions ?? SessionDefaults.MaxSessions
    if (!Number.isInteger(maxSessions) || maxSessions < 1) throw new RangeError(SessionMessage.invalidMaxSessions)
    this.#maxSessions = maxSessions
    this.#now = options.now ?? systemRuntime.now
  }

  get(id: string): Promise<SessionData | undefined> {
    const stored = this.#takeLive(id)
    if (stored === undefined) return Promise.resolve(undefined)
    this.#mapFor(stored.data).set(id, stored)
    return Promise.resolve(structuredClone(stored.data))
  }

  set(id: string, data: SessionData, ttlMs: number): Promise<void> {
    this.#remove(id)
    this.#evictOldest()
    this.#store(id, data, ttlMs)
    return Promise.resolve()
  }

  replaceIfPresent(id: string, data: SessionData, ttlMs: number): Promise<boolean> {
    if (this.#takeLive(id) === undefined) return Promise.resolve(false)
    this.#store(id, data, ttlMs)
    return Promise.resolve(true)
  }

  moveIfPresent(oldId: string, newId: string, data: SessionData, ttlMs: number): Promise<boolean> {
    if (this.#takeLive(oldId) === undefined) return Promise.resolve(false)
    this.#remove(newId)
    this.#store(newId, data, ttlMs)
    return Promise.resolve(true)
  }

  delete(id: string): Promise<void> {
    this.#remove(id)
    return Promise.resolve()
  }

  #takeLive(id: string): StoredSession | undefined {
    const stored = this.#anonymous.get(id) ?? this.#signedIn.get(id)
    this.#remove(id)
    return stored === undefined || this.#isExpired(stored) ? undefined : stored
  }

  #isExpired(stored: StoredSession): boolean {
    return stored.expiresAt <= this.#now()
  }

  #store(id: string, data: SessionData, ttlMs: number): void {
    this.#mapFor(data).set(id, { data: structuredClone(data), expiresAt: this.#now() + ttlMs })
  }

  #mapFor(data: SessionData): Map<string, StoredSession> {
    return PRINCIPAL_SESSION_KEY in data ? this.#signedIn : this.#anonymous
  }

  #remove(id: string): void {
    this.#anonymous.delete(id)
    this.#signedIn.delete(id)
  }

  #evictOldest(): void {
    while (this.#anonymous.size + this.#signedIn.size >= this.#maxSessions) {
      const sessions = this.#anonymous.size > 0 ? this.#anonymous : this.#signedIn
      const [oldest] = sessions.keys()
      if (oldest === undefined) return
      sessions.delete(oldest)
    }
  }
}
