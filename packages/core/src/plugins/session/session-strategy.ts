import type { AuthStrategy, Principal } from '../auth/index.ts'
import { freezePrincipal } from '../auth/auth.ts'
import type { KovexBuilder } from '../../app/builder.ts'
import { ApiKeyLocation, type OpenApiSecurityScheme } from '../../openapi/document.ts'
import { sessionOf } from './session-of.ts'
import { sessionCookieNames } from './session-plugin.ts'
import { SessionError, SessionMessage } from './session-messages.ts'
import { PRINCIPAL_SESSION_KEY } from './session.ts'

const STRATEGY_NAME = 'session'

function isPrincipal(value: unknown): value is Principal {
  return typeof value === 'object' && value !== null
    && 'subject' in value && typeof value.subject === 'string'
    && 'claims' in value && typeof value.claims === 'object' && value.claims !== null
}

function cookieSchemeOf(app: KovexBuilder): OpenApiSecurityScheme {
  const cookieName = sessionCookieNames.get(app)
  if (cookieName === undefined) throw new SessionError(SessionMessage.installedAfterAuth)
  return { type: 'apiKey', in: ApiKeyLocation.Cookie, name: cookieName }
}

/**
 * Admits a request whose session holds a signed-in principal; the browser presents it as the session cookie, whose
 * name the strategy reads from the Session plugin, so install Session before Auth.
 */
export function createSessionStrategy(): AuthStrategy {
  return {
    name: STRATEGY_NAME,
    scheme: cookieSchemeOf,
    authenticate(ctx) {
      const stored = sessionOf(ctx).get(PRINCIPAL_SESSION_KEY, isPrincipal)
      return Promise.resolve(stored === undefined ? undefined : freezePrincipal(stored))
    }
  }
}
