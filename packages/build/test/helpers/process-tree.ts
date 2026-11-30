import { spawnSync } from 'node:child_process'

const LIST_CHILDREN = 'pgrep'
const PARENT_FLAG = '-P'
const SHOW_PROCESS = 'ps'
const COMMAND_ONLY_ARGS = ['-o', 'command=', '-p'] as const
const NO_SUCH_PROCESS = 'ESRCH'
// Signal 0 delivers nothing; the call only reports whether the process exists.
const EXISTENCE_PROBE = 0

function childPids(pid: number): number[] {
  const listed = spawnSync(LIST_CHILDREN, [PARENT_FLAG, String(pid)], { encoding: 'utf8' })
  return listed.stdout.split('\n').filter((line) => line.length > 0).map(Number)
}

// Every process below the given one, at any depth.
export function descendantPids(pid: number): number[] {
  return childPids(pid).flatMap((child) => [child, ...descendantPids(child)])
}

// The command line of a process, or '' once it has exited.
export function commandOf(pid: number): string {
  return spawnSync(SHOW_PROCESS, [...COMMAND_ONLY_ARGS, String(pid)], { encoding: 'utf8' }).stdout.trim()
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, EXISTENCE_PROBE)
    return true
  } catch (error: unknown) {
    if (error instanceof Error && 'code' in error && error.code === NO_SUCH_PROCESS) return false
    throw error
  }
}
