import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createLogger } from '../src/support/logging/logger.ts'
import { formatPretty, formatTag, colorEnabled, FORMAT_ENV, JSON_FORMAT, jsonLine } from '../src/support/logging/log-format.ts'
import { renderBanner, BannerMode, urlHost } from '../src/support/logging/banner.ts'
import { KOVEX_VERSION } from '../src/support/runtime/version.ts'
import { record } from '../../../test-support/values.ts'

const ESC = '\u001b['
const ANSI_PATTERN = new RegExp(`${ESC}[0-9;]*m`)

describe('pretty log lines', () => {
  test('each line starts with the level tag and shows the message and fields', () => {
    const lines: string[] = []
    createLogger({ write: (line) => lines.push(line), color: false }).info('listening', { port: 3000 })
    assert.equal(lines.length, 1)
    assert.match(lines.at(0) ?? '', /^\d{2}:\d{2}:\d{2}\.\d{3} \[INFO\] listening port=3000$/)
  })

  test('debug, warn and error use their own tags', () => {
    const lines: string[] = []
    const log = createLogger({ level: 'debug', write: (line) => lines.push(line), color: false })
    log.debug('d'); log.warn('w'); log.error('e')
    assert.deepEqual(lines.map((line) => line.match(/\[(\w+)\]/)?.[1]), ['DEBUG', 'WARN', 'ERROR'])
  })

  test('the tag is colored when color is on, and plain when it is off', () => {
    assert.match(formatTag('info', true), ANSI_PATTERN)
    assert.equal(formatTag('info', false), '[INFO]')
  })

  test('the default format is pretty, and JSON is chosen with KOVEX_LOG_FORMAT=json', () => {
    const previous = process.env[FORMAT_ENV]
    try {
      delete process.env[FORMAT_ENV]
      const pretty: string[] = []
      createLogger({ write: (line) => pretty.push(line), color: false }).info('a')
      assert.match(pretty.at(0) ?? '', /\[INFO\] a$/)

      process.env[FORMAT_ENV] = JSON_FORMAT
      const json: string[] = []
      createLogger({ write: (line) => json.push(line), color: false }).info('a')
      assert.equal(JSON.parse(json.at(0) ?? '{}').msg, 'a')
    } finally {
      if (previous === undefined) delete process.env[FORMAT_ENV]
      else process.env[FORMAT_ENV] = previous
    }
  })

  test('an error field shows its name and message, with the stack indented under it', () => {
    const line = formatPretty({ level: 'error', time: 0, msg: 'failed', err: new TypeError('bad') }, false)
    assert.match(line, /failed err=TypeError: bad/)
    assert.match(line, /\n {4}at /)
  })

  test('colorEnabled honours NO_COLOR and FORCE_COLOR before the terminal', () => {
    assert.equal(colorEnabled({ isTTY: true }, { NO_COLOR: '1' }), false)
    assert.equal(colorEnabled({ isTTY: false }, { FORCE_COLOR: '1' }), true)
    assert.equal(colorEnabled({ isTTY: false }, { FORCE_COLOR: '0' }), false)
    assert.equal(colorEnabled({ isTTY: true }, {}), true)
    assert.equal(colorEnabled({ isTTY: false }, {}), false)
  })
})

describe('banner', () => {
  test('urlHost brackets an IPv6 host and leaves IPv4 and names alone', () => {
    assert.equal(urlHost('::1'), '[::1]')
    assert.equal(urlHost('127.0.0.1'), '127.0.0.1')
    assert.equal(urlHost('localhost'), 'localhost')
  })

  test('shows the name, version, mode and the local URL', () => {
    const text = renderBanner({ mode: BannerMode.Development, version: '1.2.3', host: 'localhost', port: 3000, readyMs: 73 }, false)
    assert.match(text, /KOVEX/)
    assert.match(text, /v1\.2\.3/)
    assert.match(text, /development/)
    assert.match(text, /http:\/\/localhost:3000\//)
    assert.match(text, /73 ms/)
  })

  test('the production banner omits the ready time when none is given', () => {
    const text = renderBanner({ mode: BannerMode.Production, version: '1.0.0', host: 'localhost', port: 8080 }, false)
    assert.match(text, /production/)
    assert.doesNotMatch(text, / ms/)
  })

  test('KOVEX_VERSION matches the core package version', () => {
    const pkg = record(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')))
    assert.equal(KOVEX_VERSION, pkg.version)
  })
})

test('a line with an unknown level still prints, with the raw level as its tag', () => {
  const line = formatPretty({ level: 'verbose', time: 0, msg: 'still here' }, false)
  assert.match(line, /\[verbose\] still here$/)
})

describe('pretty lines keep what the JSON format keeps', () => {
  const CIRCULAR_MARK = '[Circular]'
  const EMPTY_MESSAGE_SPACE = ' '

  test('a circular object field is printed with a circular marker, not dropped', () => {
    const cyclic: Record<string, unknown> = { name: 'loop' }
    cyclic.self = cyclic
    const line = formatPretty({ level: 'info', time: 0, msg: 'with cycle', cyc: cyclic }, false)
    assert.ok(line.includes(CIRCULAR_MARK), line)
    assert.ok(line.includes('with cycle'))
  })

  test('an error-like field whose stack is not a string still prints, with its name and message', () => {
    const malformed = { name: 'TypeError', message: 'bad', stack: 5 }
    const line = formatPretty({ level: 'error', time: 0, msg: 'failed', e: malformed }, false)
    assert.match(line, /e=TypeError: bad/)
  })

  test('a newline in a message cannot start a second line', () => {
    const line = formatPretty({ level: 'info', time: 0, msg: `first${EMPTY_MESSAGE_SPACE}\nsecond` }, false)
    assert.equal(line.includes('\n'), false, line)
    assert.ok(line.includes('first'))
  })
})

describe('the serialiser keeps values the JSON format always kept', () => {
  test('a cyclic array is printed with a circular marker, not dropped', () => {
    const cyclic: unknown[] = []
    cyclic.push(cyclic)
    assert.ok(jsonLine({ level: 'info', time: 0, msg: 'x', a: cyclic }).includes('[Circular]'))
    assert.ok(formatPretty({ level: 'info', time: 0, msg: 'x', a: cyclic }, false).includes('[Circular]'))
  })

  test('a Date keeps its ISO string and a URL keeps its href', () => {
    const line = jsonLine({ level: 'info', time: 0, msg: 'x', at: new Date(0), u: new URL('https://example.test/a') })
    assert.ok(line.includes('"at":"1970-01-01T00:00:00.000Z"'), line)
    assert.ok(line.includes('"u":"https://example.test/a"'), line)
  })

  test('a reference used twice is printed in full both times, in both formats', () => {
    const user = { id: 1 }
    const record = { level: 'info', time: 0, msg: 'x', user, owner: user }
    assert.equal(jsonLine(record).split('"id":1').length - 1, 2)
    assert.equal(formatPretty(record, false).split('{"id":1}').length - 1, 2)
  })

  test('a field key containing a newline cannot start a second line', () => {
    const line = formatPretty({ level: 'info', time: 0, msg: 'x', 'a\nINFO forged': 1 }, false)
    assert.equal(line.includes('\n'), false, line)
  })

  test('C1 control characters are escaped too', () => {
    const line = formatPretty({ level: 'info', time: 0, msg: 'x\u009b31m' }, false)
    assert.equal(line.includes('\u009b'), false)
  })
})
