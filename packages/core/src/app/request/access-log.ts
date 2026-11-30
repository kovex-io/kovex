import type { Ctx } from '../../context/ctx.ts'
import { LogEvent } from '../../support/logging/log-event.ts'
import { elapsedMillis } from '../../support/runtime/time.ts'

// One line per request. NoAccessLog is the Null Object: a disabled log costs no clock reads per request.
export interface AccessLog {
  start(): number
  finish(ctx: Ctx, status: number, startedAt: number): void
}

const NOT_TIMED = 0

export class LoggerAccessLog implements AccessLog {
  readonly #now: () => number

  constructor(now: () => number) {
    this.#now = now
  }

  start(): number {
    return this.#now()
  }

  finish(ctx: Ctx, status: number, startedAt: number): void {
    ctx.log.info(LogEvent.Request, { method: ctx.method, path: ctx.path, status, ms: elapsedMillis(this.#now, startedAt) })
  }
}

export const NoAccessLog: AccessLog = {
  start: () => NOT_TIMED,
  finish: () => {}
}
