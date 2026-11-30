import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { reportListening, DISPLAY_HOST, type ListenReportInput } from '../src/app/listen-report.ts'
import { systemRuntime } from '../src/support/runtime/runtime.ts'
import { FORMAT_ENV, JSON_FORMAT } from '../src/support/logging/log-format.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import type { Logger } from '../src/support/logging/logger.ts'

const LOOPBACK = '127.0.0.1'
const ANY_ADDRESS = '0.0.0.0'
const PORT = 3000
const IPV6_LOOPBACK = '::1'

interface Warning { msg: string; fields: Record<string, unknown> | undefined }

function recordingLogger(warnings: Warning[]): Logger {
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: (msg, fields) => { warnings.push({ msg, fields }) },
    error: () => {},
    child: () => logger
  }
  return logger
}

function report(overrides: Partial<ListenReportInput>): { written: string[]; warnings: Warning[] } {
  const written: string[] = []
  const warnings: Warning[] = []
  reportListening({
    address: LOOPBACK,
    port: PORT,
    dev: false,
    banner: true,
    runtime: systemRuntime,
    log: recordingLogger(warnings),
    output: (text) => { written.push(text) },
    containerProbe: { isContainer: () => false },
    ...overrides
  })
  return { written, warnings }
}

describe('reportListening', () => {
  test('with JSON logs the banner is not written', () => {
    const runtime = { ...systemRuntime, env: { [FORMAT_ENV]: JSON_FORMAT } }
    assert.equal(report({ runtime }).written.length, 0)
  })

  test('a loopback address inside a container is warned about', () => {
    const { warnings } = report({ containerProbe: { isContainer: () => true } })
    assert.equal(warnings.length, 1)
    assert.equal(warnings[0]?.msg, LogEvent.LoopbackInContainer)
    assert.equal(warnings[0]?.fields?.['host'], LOOPBACK)
  })

  test('the any-address is shown as localhost in the banner', () => {
    const { written } = report({ address: ANY_ADDRESS })
    assert.ok(written.join('').includes(`http://${DISPLAY_HOST}:${PORT}/`))
  })

  test('the banner brackets an IPv6 host', () => {
    const { written } = report({ address: IPV6_LOOPBACK })
    assert.ok(written.join('').includes(`http://[${IPV6_LOOPBACK}]:${PORT}/`))
  })

  test('banner false writes nothing', () => {
    assert.equal(report({ banner: false }).written.length, 0)
  })
})
