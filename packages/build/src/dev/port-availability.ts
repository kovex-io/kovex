import { createServer } from 'node:net'
import { MAX_PORT } from '../port.ts'
import { PROBE_TIMEOUT_MS, UNSUPPORTED_FAMILY_CODE } from './constants.ts'

export type PortProbe = (port: number) => Promise<boolean>

// Binding is the only reliable test: a port can be taken by a process that does not answer HTTP.
// A host family the machine does not support (no IPv6) cannot hold the port, so it is skipped.
export type BindProbe = (port: number, host: string, signal: AbortSignal) => Promise<boolean>

export function isPortFree(hosts: readonly string[], bind: BindProbe = canBind, timeoutMs: number = PROBE_TIMEOUT_MS): PortProbe {
  return async (port) => {
    const results = await Promise.all(hosts.map((host) => bind(port, host, AbortSignal.timeout(timeoutMs))))
    return results.every(Boolean)
  }
}

// An aborted probe closes its server and reports the port as not free, so a slow bind cannot hold the port.
export function canBind(port: number, host: string, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer()
    const settle = (free: boolean): void => {
      signal.removeEventListener('abort', giveUp)
      resolve(free)
    }
    const giveUp = (): void => {
      server.close()
      settle(false)
    }
    if (signal.aborted) return giveUp()
    signal.addEventListener('abort', giveUp, { once: true })
    server.once('error', (error: NodeJS.ErrnoException) => settle(error.code === UNSUPPORTED_FAMILY_CODE))
    server.listen(port, host, () => server.close(() => settle(true)))
  })
}

export async function findFreePort(from: number, isFree: PortProbe, scanLimit: number): Promise<number | undefined> {
  for (let port = from; port < from + scanLimit && port <= MAX_PORT; port++) {
    if (await isFree(port)) return port
  }
  return undefined
}
