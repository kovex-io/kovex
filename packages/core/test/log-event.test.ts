import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { Environment } from '../src/support/runtime/environment.ts'
import { Signal } from '../src/support/runtime/signal.ts'
import { RouteOutcome } from '../src/routing/route-outcome.ts'
import { isErrorStatus, HttpStatus, STATUS_TEXT, UNKNOWN_REASON } from '../src/support/http/status.ts'
import { elapsedMillis } from '../src/support/runtime/time.ts'
import { LOG_LEVELS } from '../src/support/logging/logger.ts'
import { PHASE_SEQUENCE } from '../src/app/request/pipeline.ts'

test('string constants keep their existing values', () => {
  assert.deepEqual({ ...LogEvent }, {
    Request: 'request', UnhandledError: 'unhandled error', HandlerFailed: 'handler failed', ErrorFormatFailed: 'error body format failed', ShuttingDown: 'shutting down', AuthStrategyFailed: 'auth strategy failed', HealthCheckFailed: 'readiness check failed',
    ResponseInvalid: 'response does not match its declared schema', ShutdownListenerFailed: 'shutdown listener failed',
    LoopbackInContainer: 'listening on loopback inside a container; the port is unreachable from outside, set HOST=0.0.0.0',
    CompressionAfterStatic: 'Compression is installed after Static, so static files are not compressed; install Compression first'
  })
  assert.deepEqual({ ...Environment }, { Variable: 'NODE_ENV', Development: 'development' })
  assert.deepEqual({ ...Signal }, { Terminate: 'SIGTERM', Interrupt: 'SIGINT' })
  assert.deepEqual({ ...RouteOutcome }, { Found: 'found', MethodNotAllowed: 'method-not-allowed', NotFound: 'not-found' })
})

test('isErrorStatus covers 4xx and 5xx only', () => {
  assert.equal(isErrorStatus(399), false)
  assert.equal(isErrorStatus(HttpStatus.BadRequest), true)
  assert.equal(isErrorStatus(HttpStatus.InternalServerError), true)
  assert.equal(isErrorStatus(599), true)
  assert.equal(isErrorStatus(600), false)
  assert.equal(isErrorStatus(HttpStatus.OK), false)
})

test('unknown status codes fall back to a named reason', () => {
  assert.equal(STATUS_TEXT[999] ?? UNKNOWN_REASON, UNKNOWN_REASON)
  assert.equal(UNKNOWN_REASON, 'Unknown')
})

test('elapsedMillis rounds to two decimals and is not negative', () => {
  const now = (): number => 12.3456
  const value = elapsedMillis(now, 0)
  assert.ok(value === 12.35, String(value))
  assert.equal(value, Number(value.toFixed(2)))
})

test('ordering is expressed by list position, not numbers', () => {
  assert.deepEqual([...LOG_LEVELS], ['debug', 'info', 'warn', 'error', 'silent'])
  assert.deepEqual([...PHASE_SEQUENCE], ['setup', 'monitoring', 'security', 'negotiation', 'validation', 'call', 'fallback'])
})

import { reasonPhrase } from '../src/support/http/status.ts'

test('reasonPhrase falls back to the unknown phrase', () => {
  assert.equal(reasonPhrase(HttpStatus.NotFound), 'Not Found')
  assert.equal(reasonPhrase(999), UNKNOWN_REASON)
})
