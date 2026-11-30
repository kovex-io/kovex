// Which routes each benchmark server is measured on, and how a server's "listening" line is read. Pure, so it is unit tested.
import { isRecord } from '../../test-support/values.ts'

export interface BenchRoute {
  readonly label: string
  readonly url: string
  readonly method: string
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: string
}

export interface Listening {
  readonly port: number
  /** Request headers the load generator sends on every request, such as the cookie of a session the server created for the run. */
  readonly headers: Readonly<Record<string, string>>
}

const LISTENING = 'listening'
const JSON_HEADERS = { 'content-type': 'application/json' }

const READ_ROUTE: BenchRoute = { label: 'GET /users/:id', url: '/users/42', method: 'GET' }
const WRITE_ROUTE: BenchRoute = { label: 'POST /users', url: '/users', method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ name: 'Bo', email: 'bo@example.com' }) }
const SHARED_ROUTES: readonly BenchRoute[] = [READ_ROUTE, WRITE_ROUTE]

// The plugin servers answer one route each: the cost of a plugin is read against `kovex` on the shared read route.
const OWN_ROUTES: Readonly<Record<string, readonly BenchRoute[]>> = {
  'kovex-session': [READ_ROUTE],
  'kovex-static': [{ label: 'GET /assets/app-3f9a1c2b.js', url: '/assets/app-3f9a1c2b.js', method: 'GET' }]
}

export function routesFor(server: string): readonly BenchRoute[] {
  return OWN_ROUTES[server] ?? SHARED_ROUTES
}

export function allRouteLabels(servers: readonly string[]): string[] {
  return [...new Set(servers.flatMap((server) => routesFor(server).map((route) => route.label)))]
}

function textHeaders(value: unknown): Record<string, string> | undefined {
  if (value === undefined) return {}
  if (!isRecord(value)) return undefined
  const entries = Object.entries(value)
  return entries.every((entry): entry is [string, string] => typeof entry[1] === 'string') ? Object.fromEntries(entries) : undefined
}

export function parseListening(line: string): Listening | undefined {
  try {
    const parsed: unknown = JSON.parse(line)
    if (!isRecord(parsed) || parsed.msg !== LISTENING || typeof parsed.port !== 'number') return undefined
    const headers = textHeaders(parsed.headers)
    return headers === undefined ? undefined : { port: parsed.port, headers }
  } catch {
    return undefined
  }
}
