export class SessionError extends Error {}

export const SessionMessage = {
  notInstalled: 'sessionOf needs the Session plugin: app.install(Session, { secrets })',
  installedAfterAuth: 'The session strategy needs the Session plugin installed before Auth',
  invalidTtl: 'Session ttlMs must be a positive whole number of milliseconds',
  invalidMaxSessions: 'MemorySessionStore: maxSessions must be a positive integer',
  csrfRejected: 'The request needs its CSRF token'
} as const
