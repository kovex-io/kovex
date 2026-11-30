import type { Ctx } from '../../context/ctx.ts'
import { Reply } from '../../context/reply.ts'
import { isThenable, type MaybePromise } from '../../support/text/thenable.ts'

/**
 * Stage names in the order the pipeline runs them. An app names a stage by its value, `app.intercept('security', fn)`,
 * and the type `Phase` checks it; the plugins in core name it through this object, as `Phase.Security`.
 */
export const Phase = {
  Setup: 'setup',
  Monitoring: 'monitoring',
  Security: 'security',
  Negotiation: 'negotiation',
  Validation: 'validation',
  Call: 'call',
  Fallback: 'fallback'
} as const

export type Phase = (typeof Phase)[keyof typeof Phase]

export const PHASE_SEQUENCE: readonly Phase[] = [
  Phase.Setup, Phase.Monitoring, Phase.Security, Phase.Negotiation, Phase.Validation, Phase.Call, Phase.Fallback
]

const phaseRank = (phase: Phase): number => PHASE_SEQUENCE.indexOf(phase)

/** Middleware: call `next()` to continue, or return a Reply to short-circuit. */
export type Interceptor = (ctx: Ctx, next: () => Promise<Reply>) => Promise<Reply>

export interface InterceptorEntry {
  phase: Phase
  fn: Interceptor
  /** Registration order; breaks ties within a phase. */
  seq: number
}

/** The last stage: a Reply now, or a promise of one. */
export type Terminal = (ctx: Ctx) => MaybePromise<Reply>

/** Runs the chain. With no interceptor and a synchronous terminal it hands back the Reply itself, not a promise. */
export type Runner = (ctx: Ctx, terminal: Terminal) => MaybePromise<Reply>

/** Turns an error from a stage below into the Reply an outer stage sees. */
export type ErrorToReply = (err: unknown, ctx: Ctx) => Reply

const PipelineMessage = {
  NotAReply: 'An interceptor must return the Reply from next() or a new Reply'
} as const

// The type says Reply; a JavaScript caller, or an interceptor that forgot `return`, can still hand back anything.
function replyFrom(value: unknown): Reply {
  if (value instanceof Reply) return value
  throw new TypeError(PipelineMessage.NotAReply)
}

/**
 * Sort once (phase, then registration order) and return the chain runner. Copies its input. With no interceptors the
 * terminal is called directly. The `next()` handed to an interceptor never rejects: an error from the stages below it,
 * thrown or rejected, becomes `toReply(err, ctx)`, so outer interceptors still add their headers to the reply. A stage
 * that returns something other than a Reply is such an error. An error from the outermost interceptor is thrown or
 * rejected to the caller. A Reply an interceptor returns that this request did not build, such as a shared constant, is
 * copied before an outer stage can change it.
 */
export function composeRunner(entries: readonly InterceptorEntry[], toReply: ErrorToReply): Runner {
  const chain = [...entries].sort((a, b) => phaseRank(a.phase) - phaseRank(b.phase) || a.seq - b.seq).map((e) => e.fn)
  const run = (ctx: Ctx, i: number, terminal: Terminal): MaybePromise<Reply> => {
    const fn = chain[i]
    if (fn === undefined) return terminal(ctx)
    return Promise.resolve(fn(ctx, () => below(ctx, i + 1, terminal))).then((value) => ctx.adopt(replyFrom(value)))
  }
  const below = (ctx: Ctx, i: number, terminal: Terminal): Promise<Reply> => {
    try {
      const reply = run(ctx, i, terminal)
      return isThenable(reply) ? Promise.resolve(reply).catch((err: unknown) => toReply(err, ctx)) : Promise.resolve(reply)
    } catch (err) {
      return Promise.resolve(toReply(err, ctx))
    }
  }
  return (ctx, terminal) => run(ctx, 0, terminal)
}
