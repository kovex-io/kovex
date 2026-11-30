// What the cost probe (scripts/lib/cost-probe.mjs) prints, and what bench:cost reports per server and route. Pure, so it is unit tested.
import { isRecord } from '../../test-support/values.ts'

const COST_PREFIX = 'COST '
const IDLE_PREFIX = 'IDLE '

export interface RequestCost {
  readonly server: string
  readonly route: 'GET' | 'POST'
  readonly requestsPerSecond: number
  readonly cpuMicrosPerRequest: number
  readonly promisesPerRequest: number
  readonly errorsPerRequest: number
  readonly headerBytesPerReply: number
}

export interface IdleMemory {
  readonly rssBytes: number
  readonly heapUsedBytes: number
}

export type ProbeReading =
  | { readonly kind: 'time'; readonly requests: number; readonly cpuMicrosPerRequest: number }
  | { readonly kind: 'count'; readonly requests: number; readonly promisesPerRequest: number; readonly errorsPerRequest: number; readonly headerBytesPerReply: number }

function jsonAfter(line: string, prefix: string): Record<string, unknown> | undefined {
  if (!line.startsWith(prefix)) return undefined
  try {
    const parsed: unknown = JSON.parse(line.slice(prefix.length))
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function numbers(fields: Record<string, unknown>, keys: readonly string[]): ReadonlyMap<string, number> | undefined {
  const picked = new Map<string, number>()
  for (const key of keys) {
    const value = fields[key]
    if (typeof value !== 'number') return undefined
    picked.set(key, value)
  }
  return picked
}

const TIME_KEYS = ['requests', 'cpuMicros'] as const
const COUNT_KEYS = ['requests', 'promises', 'errors', 'headerBytes'] as const
const IDLE_KEYS = ['rss', 'heapUsed'] as const

const read = (values: ReadonlyMap<string, number>, key: string): number => values.get(key) ?? 0

export function parseProbeLine(line: string): ProbeReading | undefined {
  const fields = jsonAfter(line, COST_PREFIX)
  if (fields === undefined) return undefined
  const time = numbers(fields, TIME_KEYS)
  const count = numbers(fields, COUNT_KEYS)
  const values = time ?? count
  const requests = values === undefined ? 0 : read(values, 'requests')
  if (values === undefined || requests <= 0) return undefined
  if (time !== undefined) return { kind: 'time', requests, cpuMicrosPerRequest: read(time, 'cpuMicros') / requests }
  return {
    kind: 'count',
    requests,
    promisesPerRequest: read(values, 'promises') / requests,
    errorsPerRequest: read(values, 'errors') / requests,
    headerBytesPerReply: read(values, 'headerBytes') / requests
  }
}

export function parseIdleLine(line: string): IdleMemory | undefined {
  const fields = jsonAfter(line, IDLE_PREFIX)
  const memory = fields === undefined ? undefined : numbers(fields, IDLE_KEYS)
  return memory === undefined ? undefined : { rssBytes: read(memory, 'rss'), heapUsedBytes: read(memory, 'heapUsed') }
}

export function firstReading<T>(text: string, parse: (line: string) => T | undefined): T | undefined {
  return text.split('\n').map(parse).find((reading) => reading !== undefined)
}
