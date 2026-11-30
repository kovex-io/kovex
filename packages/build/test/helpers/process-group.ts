import type { ChildProcess } from 'node:child_process'

// Signals the whole process group, so grandchildren (the dev child under `kovex dev`) die with their parent.
// Requires the child to have been spawned with `detached: true`.
export function killProcessGroup(child: ChildProcess, signal: NodeJS.Signals = 'SIGTERM'): void {
  if (child.pid === undefined) return
  process.kill(-child.pid, signal)
}
