import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLogger } from '../src/support/logging/logger.ts'
import { first, record, text } from '../../../test-support/values.ts'

const capture = (opts: Parameters<typeof createLogger>[0] = {}) => {
  const lines: Record<string, unknown>[] = []
  const log = createLogger({ format: 'json', ...opts, write: (l) => lines.push(JSON.parse(l)) })
  return { log, lines }
}

test('writes one JSON object with level, time and msg', () => {
  const { log, lines } = capture()
  log.info('hello', { a: 1 })
  assert.equal(lines.length, 1)
  assert.equal(first(lines).level, 'info')
  assert.equal(first(lines).msg, 'hello')
  assert.equal(first(lines).a, 1)
  assert.equal(typeof first(lines).time, 'number')
})

test('level filtering drops lower levels', () => {
  const { log, lines } = capture({ level: 'warn' })
  log.debug('d'); log.info('i'); log.warn('w'); log.error('e')
  assert.deepEqual(lines.map((l) => l.level), ['warn', 'error'])
})

test('silent writes nothing', () => {
  const { log, lines } = capture({ level: 'silent' })
  log.error('e')
  assert.equal(lines.length, 0)
})

test('child bindings are included and inherited', () => {
  const { log, lines } = capture()
  log.child({ svc: 'a' }).child({ req: 7 }).info('x')
  assert.equal(first(lines).svc, 'a')
  assert.equal(first(lines).req, 7)
})

test('fields cannot overwrite reserved keys', () => {
  const { log, lines } = capture()
  log.info('real', { level: 'fake', msg: 'fake', time: 0 })
  assert.equal(first(lines).level, 'info')
  assert.equal(first(lines).msg, 'real')
  assert.notEqual(first(lines).time, 0)
})

test('Error fields serialize to name, message, stack', () => {
  const { log, lines } = capture()
  log.error('failed', { err: new TypeError('bad') })
  const e = record(first(lines).err)
  assert.equal(e.name, 'TypeError')
  assert.equal(e.message, 'bad')
  assert.match(text(e.stack), /TypeError/)
})

test('circular fields and bigint never throw', () => {
  const { log, lines } = capture()
  const a: Record<string, unknown> = {}
  a.self = a
  log.info('c', { a, n: 10n })
  assert.equal(record(first(lines).a).self, '[Circular]')
  assert.equal(first(lines).n, '10')
})

test('a throwing write function never breaks the caller', () => {
  const log = createLogger({ write: () => { throw new Error('disk full') } })
  assert.doesNotThrow(() => log.info('x'))
})

test('a child logger keeps the format its parent resolved, without reading the environment again', () => {
  const previous = process.env.KOVEX_LOG_FORMAT
  const lines: string[] = []
  try {
    delete process.env.KOVEX_LOG_FORMAT
    const parent = createLogger({ color: false, write: (line) => lines.push(line) })
    process.env.KOVEX_LOG_FORMAT = 'json'
    parent.child({ id: 1 }).info('after the change')
  } finally {
    if (previous === undefined) delete process.env.KOVEX_LOG_FORMAT
    else process.env.KOVEX_LOG_FORMAT = previous
  }
  assert.match(lines[0] ?? '', /\[INFO\] after the change/)
})
