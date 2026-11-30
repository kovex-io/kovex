import { spawn } from 'node:child_process'
import autocannon from 'autocannon'
import { parseListening } from './lib/bench-routes.ts'
import { nonSuccessCount, successfulRate } from './lib/bench-stats.ts'

// A run with any reply that is not 2xx is not a throughput figure, so it must not be recorded as one.
const INVALID_RUN_EXIT_CODE = 2

function parseArgs() {
  const args = process.argv.slice(2)
  const result = { file: '', seconds: 10, connections: 32 }

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--seconds') {
      result.seconds = parseInt(args[++i], 10)
    } else if (args[i] === '--connections') {
      result.connections = parseInt(args[++i], 10)
    } else if (!args[i].startsWith('-')) {
      result.file = args[i]
    }
  }

  if (!result.file) {
    console.error('Usage: bench-throughput.mjs <file> [--seconds 10] [--connections 32]')
    process.exit(1)
  }

  return result
}

async function startServer(file) {
  const child = spawn('node', [file], {
    // The readiness line is read as JSON, so the benchmark asks for structured logs.
    env: { ...process.env, PORT: '0', NODE_ENV: 'production', KOVEX_LOG_FORMAT: 'json' },
    stdio: ['ignore', 'pipe', 'pipe']
  })

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill()
      reject(new Error('Server did not print listening log within 10 seconds'))
    }, 10000)

    child.stdout.on('data', (data) => {
      const listening = parseListening(data.toString().trim())
      if (listening === undefined) return
      clearTimeout(timeout)
      resolve({ child, port: listening.port })
    })

    child.on('error', (err) => {
      clearTimeout(timeout)
      reject(err)
    })
  })
}

async function main() {
  const { file, seconds, connections } = parseArgs()

  let server
  try {
    server = await startServer(file)
  } catch (err) {
    console.error(err.message)
    process.exit(1)
  }

  const url = `http://127.0.0.1:${server.port}`

  try {
    const getResults = await autocannon({
      url: `${url}/users/42`,
      connections,
      duration: seconds,
      pipelining: 1,
      headers: { 'accept': 'application/json' }
    })

    const postResults = await autocannon({
      url: `${url}/users`,
      connections,
      duration: seconds,
      pipelining: 1,
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'accept': 'application/json'
      },
      body: JSON.stringify({ name: 'Bo', email: 'bo@example.com' })
    })

    const runs = [['GET /users/:id', getResults], ['POST /users', postResults]]
    const invalid = runs.filter(([, result]) => nonSuccessCount(result) > 0)
    if (invalid.length > 0) {
      for (const [label, result] of invalid) {
        console.error(`${label}: ${nonSuccessCount(result)} replies were not 2xx; this run is not a valid throughput`)
      }
      process.exitCode = INVALID_RUN_EXIT_CODE
      return
    }
    for (const [label, result] of runs) console.log(`${label}: ${Math.round(successfulRate(result))} req/s`)
  } finally {
    server.child.kill()
    await new Promise(r => server.child.on('exit', r))
  }
}

main()