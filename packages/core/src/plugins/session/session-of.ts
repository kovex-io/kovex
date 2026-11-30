import type { Ctx } from '../../context/ctx.ts'
import { SessionError, SessionMessage } from './session-messages.ts'
import { RequestSession } from './session.ts'

export const SESSION_STATE_KEY = 'session'

/** The session of this request. Throws a SessionError when the Session plugin is not installed. */
export function sessionOf(ctx: Ctx): RequestSession {
  const session = ctx.state[SESSION_STATE_KEY]
  if (!(session instanceof RequestSession)) throw new SessionError(SessionMessage.notInstalled)
  return session
}
