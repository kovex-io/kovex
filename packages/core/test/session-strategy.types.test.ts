import { createSessionStrategy } from '../src/plugins/session/index.ts'
import type { AuthStrategy } from '../src/plugins/auth/index.ts'

// Type-level test: `pnpm typecheck` is the assertion. The strategy reads the Session plugin's cookie name, so it takes none.
function sessionStrategyTakesNoCookieName(): AuthStrategy {
  // @ts-expect-error: the cookie name is the Session plugin's, given once in its config
  return createSessionStrategy({ cookieName: 'sid' })
}

export { sessionStrategyTakesNoCookieName }
