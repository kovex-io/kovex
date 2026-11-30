export type SessionData = Readonly<Record<string, unknown>>

/**
 * Where session data lives between requests. A store keeps what it is given and returns copies, and forgets a session after its ttl.
 * A custom store implements all five methods; `replaceIfPresent` and `moveIfPresent` must be atomic in the store (for example
 * `SET ... XX` and a Lua script in Redis), or a request in flight can bring back a session that `logOut` deleted.
 * A store that cannot make `moveIfPresent` check and move in one step must not be used with `regenerate`.
 */
export interface SessionStore {
  get(id: string): Promise<SessionData | undefined>
  set(id: string, data: SessionData, ttlMs: number): Promise<void>
  /** Replaces the data of a session that still exists and returns true. Returns false and stores nothing when the id is gone, deleted or expired. */
  replaceIfPresent(id: string, data: SessionData, ttlMs: number): Promise<boolean>
  /**
   * Moves a session that still exists to `newId` with `data` and a fresh ttl, deletes `oldId`, and returns true, all in one atomic step.
   * Returns false and stores nothing when `oldId` is gone, deleted or expired. `newId` is always a fresh random session id from the server, and a store may overwrite it.
   */
  moveIfPresent(oldId: string, newId: string, data: SessionData, ttlMs: number): Promise<boolean>
  delete(id: string): Promise<void>
}
