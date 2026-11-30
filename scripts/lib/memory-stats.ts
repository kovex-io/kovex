// Pure helpers for memory reports; no I/O, so they are unit tested.
const BYTES_PER_MIB = 1024 * 1024
const REQUESTS_PER_THOUSAND = 1000
const MIN_SAMPLES = 3
const WARM_UP_SAMPLES = 1

export const LEAK_TOLERANCE_BYTES = BYTES_PER_MIB

export interface MemorySample {
  readonly heapUsed: number
  readonly rss: number
  readonly external: number
  readonly arrayBuffers: number
  readonly scavenges: number
  readonly majorGcs: number
}

export interface Growth {
  readonly heapBytes: number
  readonly rssBytes: number
  readonly scavengesPer1000: (requests: number) => number
}

export function growthBetween(earlier: MemorySample, later: MemorySample): Growth {
  const scavenges = later.scavenges - earlier.scavenges
  return {
    heapBytes: later.heapUsed - earlier.heapUsed,
    rssBytes: later.rss - earlier.rss,
    scavengesPer1000: (requests) => (scavenges / requests) * REQUESTS_PER_THOUSAND
  }
}

// Heap after a forced GC must stay flat once warm: the first sample (warm-up) is not compared.
export function withinLeakTolerance(samples: readonly MemorySample[], toleranceBytes: number): boolean {
  if (samples.length < MIN_SAMPLES) throw new Error(`a leak check needs at least ${MIN_SAMPLES} samples, got ${samples.length}`)
  const afterWarmUp = samples[WARM_UP_SAMPLES]
  const last = samples.at(-1)
  if (afterWarmUp === undefined || last === undefined) throw new Error('a leak check needs at least 3 samples')
  return last.heapUsed - afterWarmUp.heapUsed <= toleranceBytes
}
