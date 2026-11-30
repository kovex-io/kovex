import type { MatchedRoute } from '../routing/spec.ts'
import { copyReply, Reply, toReply, type ReplyConverter } from './reply.ts'

/** Holds a route's replies to its declared response contract, and returns the reply to send. */
export interface ResponseGuard {
  /** The reply for what a handler returned: a value, nothing, or a Reply. */
  returned(route: MatchedRoute | undefined, value: unknown, converters: readonly ReplyConverter[]): Reply
  /** The reply for `ctx.reply(status, body)`. */
  replied(route: MatchedRoute | undefined, status: number, body: unknown, converters: readonly ReplyConverter[]): Reply
}

export function replyWithStatus(status: number, body: unknown, converters: readonly ReplyConverter[]): Reply {
  const reply = body instanceof Reply ? copyReply(body) : toReply(body, converters)
  reply.status = status
  return reply
}

/** No contract knowledge: 200 or 204 for a return, the given status for a reply. */
export const NullResponseGuard: ResponseGuard = {
  returned: (_route, value, converters) => toReply(value, converters),
  replied: (_route, status, body, converters) => replyWithStatus(status, body, converters)
}
