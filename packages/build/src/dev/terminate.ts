import { KILL_SIGNAL } from './constants.ts'
import type { ChildLike, Clock } from './ports.ts'

export interface TerminateOptions {
  readonly clock: Clock
  readonly signal: NodeJS.Signals
  readonly timeoutMs: number
}

function hasExited(child: ChildLike): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

// Asks first, then kills: resolves only once the process has exited, so nothing is left running behind the caller.
// A process that is already gone emits no further exit, so it is answered at once.
export async function terminate(child: ChildLike, options: TerminateOptions): Promise<void> {
  if (hasExited(child)) return
  await new Promise<void>((resolve) => {
    const cancelKill = options.clock.after(options.timeoutMs, () => child.kill(KILL_SIGNAL))
    const gone = (): void => {
      cancelKill()
      resolve()
    }
    child.on('exit', gone)
    // A child that cannot be signalled emits no exit; nothing more can be done for it.
    child.on('error', gone)
    child.kill(options.signal)
  })
}
