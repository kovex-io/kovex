import { constants as osConstants } from 'node:os'

export const SIGNAL_EXIT_BASE = 128

// The shell convention for a process ended by a signal: 128 plus the signal number.
export function exitCodeFor(signal: NodeJS.Signals): number {
  return SIGNAL_EXIT_BASE + osConstants.signals[signal]
}

// Restart is the supervisor's signal to respawn.
export const ExitCode = {
  Ok: 0,
  Failure: 1,
  Usage: 2,
  Restart: 75,
  Interrupted: 130,
  Terminated: 143
} as const
export type ExitCode = (typeof ExitCode)[keyof typeof ExitCode]
