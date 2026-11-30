// Pure helpers for benchmark reports; no I/O, so they are unit tested.
const THROUGHPUT_LINE = /^(GET|POST|PUT|PATCH|DELETE) (\S.*?): (\d+) req\/s$/gm
const NO_THROUGHPUT_MESSAGE = 'no throughput line in benchmark output'

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  if (sorted.length % 2 === 1) return sorted[middle] ?? 0
  return ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

export function spread(values: readonly number[]): number {
  return (Math.max(...values) - Math.min(...values)) / median(values)
}

export function parseThroughput(text: string): Record<string, number> {
  const result: Record<string, number> = {}
  for (const match of text.matchAll(THROUGHPUT_LINE)) {
    result[`${match[1]} ${match[2]}`] = Number(match[3])
  }
  if (Object.keys(result).length === 0) throw new Error(`${NO_THROUGHPUT_MESSAGE}: ${text.trim()}`)
  return result
}

// The part of an autocannon result these helpers read. autocannon counts every reply as a request, so a run whose
// connections hit a server limit (503 replies) reports those too unless the 2xx share is taken.
export interface LoadResult {
  requests: { mean: number; total: number }
  '2xx': number
}

export function successfulRate(result: LoadResult): number {
  if (result.requests.total === 0) return 0
  return (result.requests.mean * result['2xx']) / result.requests.total
}

export function nonSuccessCount(result: LoadResult): number {
  return result.requests.total - result['2xx']
}
