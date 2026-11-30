import http from 'node:http'
import net from 'node:net'

const KEEP_ALIVE_SOCKETS = 64

export interface Scenario {
  readonly name: string
  readonly expectedStatus: number | undefined   // undefined: the scenario has no response to check (an aborted request)
  send(port: number): Promise<number | undefined>
  dispose(): void
}

function request(agent: http.Agent, port: number, method: string, path: string, body?: string, extraHeaders: http.OutgoingHttpHeaders = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const headers: http.OutgoingHttpHeaders = { ...extraHeaders }
    if (body !== undefined) {
      headers['content-type'] = 'application/json'
      headers['content-length'] = Buffer.byteLength(body)
    }
    const req = http.request({ host: '127.0.0.1', port, method, path, agent, headers }, (res) => {
      res.resume()
      res.on('end', () => resolve(res.statusCode ?? 0))
    })
    req.on('error', reject)
    req.end(body)
  })
}

export function httpScenario(options: { name: string; method: string; path: string; body?: string; status: number; keepAlive?: boolean }): Scenario {
  const keepAlive = options.keepAlive ?? true
  const agent = new http.Agent({ keepAlive, maxSockets: KEEP_ALIVE_SOCKETS })
  const headers: http.OutgoingHttpHeaders = keepAlive ? {} : { connection: 'close' }
  return {
    name: options.name,
    expectedStatus: options.status,
    send: (port) => request(agent, port, options.method, options.path, options.body, headers),
    dispose: () => agent.destroy()
  }
}

// Opens a connection, sends a head that promises a body, sends part of it and drops the socket.
export function abortMidBodyScenario(): Scenario {
  const head = 'POST /users HTTP/1.1\r\nHost: localhost\r\nContent-Type: application/json\r\nContent-Length: 1000\r\n\r\n{"name":"B'
  return {
    name: 'client aborts mid-body',
    expectedStatus: undefined,
    send: (port) => new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1', () => {
        // A reset is what a crashed client sends, and it leaves no TIME_WAIT behind, so thousands of aborts fit in the port range.
        socket.write(head, () => socket.resetAndDestroy())
      })
      socket.on('error', reject)
      socket.on('close', () => resolve(undefined))
    }),
    dispose: () => undefined
  }
}

export interface DriveResult {
  readonly sent: number
  readonly unexpectedStatuses: number
}

// Sends `requests` requests with `concurrency` workers and counts responses whose status was not the expected one.
export async function drive(scenario: Scenario, port: number, requests: number, concurrency: number): Promise<DriveResult> {
  let remaining = requests
  let unexpected = 0
  const worker = async (): Promise<void> => {
    while (remaining > 0) {
      remaining--
      const status = await scenario.send(port)
      if (scenario.expectedStatus !== undefined && status !== scenario.expectedStatus) unexpected++
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  return { sent: requests, unexpectedStatuses: unexpected }
}
