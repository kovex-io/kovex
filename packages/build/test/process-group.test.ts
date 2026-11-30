import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { killProcessGroup } from './helpers/process-group.ts'

const EXIT_WAIT_MS = 2000
const POLL_MS = 25

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

test('killProcessGroup ends a child and its grandchild', async () => {
  const child = spawn('sh', ['-c', 'sleep 30 & echo $!; wait'], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const grandchild = await new Promise<number>((resolve) => {
    child.stdout.once('data', (chunk: Buffer) => resolve(Number(chunk.toString().trim())))
  })
  assert.equal(alive(child.pid ?? -1), true)
  assert.equal(alive(grandchild), true)

  killProcessGroup(child, 'SIGTERM')
  const deadline = Date.now() + EXIT_WAIT_MS
  while ((alive(child.pid ?? -1) || alive(grandchild)) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }
  assert.equal(alive(grandchild), false)
})
