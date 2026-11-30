// Shared by bench:cost and bench:memory: start a built server and measure it with autocannon.
import { execFile, spawn, type ChildProcessByStdio } from 'node:child_process'
import net from 'node:net'
import { resolve } from 'node:path'
import type { Readable } from 'node:stream'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const AUTOCANNON = resolve('node_modules/.bin/autocannon')
const CONNECTIONS = 32
const READY_TIMEOUT_MS = 15000
const POLL_MS = 50
const POST_BODY = JSON.stringify({ name: 'Bo', email: 'bo@example.com' })

const NO_ARGS: readonly string[] = []

export const LEVEL_ENV = 'KOVEX_PROFILE_LOG_LEVEL'
export const ENDPOINTS = [
  { name: 'GET /users/1', args: NO_ARGS, path: '/users/1' },
  { name: 'POST /users', args: ['-m', 'POST', '-H', 'content-type=application/json', '-b', POST_BODY], path: '/users' }
] as const
export type Endpoint = (typeof ENDPOINTS)[number]
export type Server = ChildProcessByStdio<null, Readable, Readable>

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = net.createServer()
    probe.on('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address()
      probe.close(() => (typeof address === 'object' && address !== null ? resolvePort(address.port) : reject(new Error('no free port'))))
    })
  })
}

function canConnect(port: number): Promise<boolean> {
  return new Promise((done) => {
    const socket = net.connect(port, '127.0.0.1', () => { socket.destroy(); done(true) })
    socket.on('error', () => done(false))
  })
}

// The port is chosen here because a silent logger never prints the "listening" line.
export async function startServer(file: string, nodeArgs: readonly string[], env: NodeJS.ProcessEnv): Promise<{ child: Server; port: number }> {
  const port = await freePort()
  const child = spawn(process.execPath, [...nodeArgs, file], { env: { ...process.env, PORT: String(port), NODE_ENV: 'production', ...env }, stdio: ['ignore', 'pipe', 'pipe'] })
  child.stdout.resume()
  child.stderr.resume()
  const deadline = Date.now() + READY_TIMEOUT_MS
  while (!(await canConnect(port))) {
    if (Date.now() > deadline) throw new Error('the server did not accept connections in time')
    await sleep(POLL_MS)
  }
  return { child, port }
}

export async function requestsPerSecond(port: number, endpoint: Endpoint, seconds: number): Promise<number> {
  const args = ['-c', String(CONNECTIONS), '-d', String(seconds), ...endpoint.args, '-j', `http://127.0.0.1:${port}${endpoint.path}`]
  const { stdout } = await execFileAsync(AUTOCANNON, args)
  const result = new Map(Object.entries(JSON.parse(stdout)))
  const requests = result.get('requests')
  const average = typeof requests === 'object' && requests !== null ? new Map(Object.entries(requests)).get('average') : undefined
  if (typeof average !== 'number') throw new Error('autocannon output has no requests.average')
  return average
}

