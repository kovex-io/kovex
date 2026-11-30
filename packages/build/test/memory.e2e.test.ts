import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from '../src/build.ts'
import { LEAK_TOLERANCE_BYTES, withinLeakTolerance, type MemorySample } from '../../../scripts/lib/memory-stats.ts'
import { ProbedServer } from './helpers/memory-probe.ts'
import { abortMidBodyScenario, drive, httpScenario, type Scenario } from './helpers/load.ts'

const EXAMPLE = fileURLToPath(new URL('../../../examples/aot/app.ts', import.meta.url))
const ROUNDS = 4
const REQUESTS_PER_ROUND = 20_000
// Server-closed connections stay in TIME_WAIT; the ephemeral range is about 16k ports, so each round stays well under it.
const CHURN_REQUESTS_PER_ROUND = 3_000
const CONCURRENCY = 16
const SCENARIO_TIMEOUT_MS = 300_000
const VALID_BODY = JSON.stringify({ name: 'Bo', email: 'bo@example.com' })
const INVALID_BODY = JSON.stringify({ name: '', email: 'not-an-email' })
const UNPROCESSABLE = 422

let outDir = ''
let serverFile = ''

before(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'kovex-memory-build-'))
  const result = await build({ entry: EXAMPLE, outDir, minify: true })
  serverFile = result.outfile
})

after(async () => {
  await rm(outDir, { recursive: true, force: true })
})

// Heap after a forced GC is read before the load, then after each round; warm-up growth is ignored by the check.
async function heapAfterRounds(scenario: Scenario, requestsPerRound: number): Promise<readonly MemorySample[]> {
  const server = await ProbedServer.start(serverFile)
  try {
    const samples: MemorySample[] = [await server.snapshot()]
    for (let round = 0; round < ROUNDS; round++) {
      const result = await drive(scenario, server.port, requestsPerRound, CONCURRENCY)
      assert.equal(result.unexpectedStatuses, 0, `${scenario.name}: every response had the expected status`)
      samples.push(await server.snapshot())
    }
    return samples
  } finally {
    scenario.dispose()
    await server.stop()
  }
}

const SCENARIOS: readonly { name: string; requestsPerRound: number; make: () => Scenario }[] = [
  { name: 'valid GET', requestsPerRound: REQUESTS_PER_ROUND, make: () => httpScenario({ name: 'valid GET', method: 'GET', path: '/users/1', status: 200 }) },
  { name: 'valid POST', requestsPerRound: REQUESTS_PER_ROUND, make: () => httpScenario({ name: 'valid POST', method: 'POST', path: '/users', body: VALID_BODY, status: 201 }) },
  { name: 'invalid POST returns 422', requestsPerRound: REQUESTS_PER_ROUND, make: () => httpScenario({ name: 'invalid POST', method: 'POST', path: '/users', body: INVALID_BODY, status: UNPROCESSABLE }) },
  { name: 'unknown route returns 404', requestsPerRound: REQUESTS_PER_ROUND, make: () => httpScenario({ name: 'unknown route', method: 'GET', path: '/nope', status: 404 }) },
  { name: 'client aborts mid-body', requestsPerRound: REQUESTS_PER_ROUND, make: () => abortMidBodyScenario() },
  { name: 'connection: close on every request', requestsPerRound: CHURN_REQUESTS_PER_ROUND, make: () => httpScenario({ name: 'connection close', method: 'GET', path: '/users/1', status: 200, keepAlive: false }) }
]

describe('leak guard on a built bundle', () => {
  for (const { name, requestsPerRound, make } of SCENARIOS) {
    test(`${name}: heap after GC stays flat across ${ROUNDS} rounds`, { timeout: SCENARIO_TIMEOUT_MS }, async () => {
      const samples = await heapAfterRounds(make(), requestsPerRound)
      const heapMb = samples.map((sample) => (sample.heapUsed / (1024 * 1024)).toFixed(2))
      assert.equal(withinLeakTolerance(samples, LEAK_TOLERANCE_BYTES), true, `heap after GC (MB) per snapshot: ${heapMb.join(', ')}`)
    })
  }
})
