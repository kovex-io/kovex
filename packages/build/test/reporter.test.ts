import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createReporter } from '../src/dev/reporter.ts'

describe('Reporter', () => {
  test('ready prints URL and start time', () => {
    const output: string[] = []
    const reporter = createReporter({
      write: (s) => output.push(s),
      now: () => 1000
    })

    reporter.ready('localhost', 3000, 150)

    assert.ok(output.some(line => line.includes('http://localhost:3000')))
    assert.ok(output.some(line => line.includes('150')))
  })

  test('reloaded prints route count and reload time', () => {
    const output: string[] = []
    const reporter = createReporter({
      write: (s) => output.push(s),
      now: () => 2000
    })

    reporter.reloaded(5, 80)

    assert.ok(output.some(line => line.includes('5')))
    assert.ok(output.some(line => line.includes('80')))
  })

  test('a failure is printed with its line and message', () => {
    const output: string[] = []
    const reporter = createReporter({
      write: (s) => output.push(s),
      now: () => 3000
    })

    const error = new Error('SyntaxError: unexpected token')
    error.stack = 'SyntaxError: unexpected token\n    at file.ts:42:10'
    reporter.failed(error)

    assert.ok(output.some(line => line.includes('42')))
    assert.ok(output.some(line => line.includes('unexpected token')))
  })

  test('restarting prints reason', () => {
    const output: string[] = []
    const reporter = createReporter({
      write: (s) => output.push(s),
      now: () => 4000
    })

    reporter.restarting('package.json changed')

    assert.ok(output.some(line => line.includes('package.json changed')))
  })
})
describe('Reporter output style', () => {
  test('ready prints the Kovex banner with the URL and the ready time', () => {
    const output: string[] = []
    createReporter({ write: (s) => output.push(s), now: () => 0 }).ready('localhost', 3000, 73)
    const text = output.join('')
    assert.match(text, /KOVEX/)
    assert.match(text, /development/)
    assert.match(text, /http:\/\/localhost:3000\/\n/)
    assert.match(text, /ready in 73 ms/)
  })

  test('reloaded and failed lines carry their level tag', () => {
    const output: string[] = []
    const reporter = createReporter({ write: (s) => output.push(s), now: () => 0 })
    reporter.reloaded(3, 10)
    reporter.failed(new Error('boom'))
    assert.match(output[0] ?? '', /\[INFO\] reloaded 3 routes/)
    assert.match(output[1] ?? '', /\[ERROR\] .*boom/)
  })

  test('colour is on only when asked for, so piped output stays plain', () => {
    const plain: string[] = []
    createReporter({ write: (s) => plain.push(s), now: () => 0 }).reloaded(1, 1)
    assert.doesNotMatch(plain.join(''), /\u001b\[/)

    const coloured: string[] = []
    createReporter({ write: (s) => coloured.push(s), now: () => 0, color: true }).reloaded(1, 1)
    assert.match(coloured.join(''), /\u001b\[/)
  })
})
