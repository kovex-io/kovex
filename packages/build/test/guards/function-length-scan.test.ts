import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { measureFunctions, MAX_FUNCTION_LINES } from '../../../../test-support/guards/function-length.ts'
import { parseSource } from '../../../../test-support/guards/parse.ts'

const measure = (text: string) => measureFunctions(parseSource('sample.ts', text))
const find = (text: string, name: string) => measure(text).find((item) => item.name === name)
const lines = (count: number, body = 'const x = 1') => ['function f() {', ...Array.from({ length: count - 2 }, () => `  ${body}`), '}'].join('\n')

describe('function length measurement', () => {
  test('a one-line function is 1 line', () => {
    assert.equal(find('const f = () => 1', 'f')?.lines, 1)
  })

  test('a function of exactly the limit is within it', () => {
    assert.equal(find(lines(MAX_FUNCTION_LINES), 'f')?.lines, MAX_FUNCTION_LINES)
  })

  test('a function one line over the limit is reported with its length', () => {
    assert.equal(find(lines(MAX_FUNCTION_LINES + 1), 'f')?.lines, MAX_FUNCTION_LINES + 1)
  })

  test('leading JSDoc and comments are not counted', () => {
    const text = ['/**', ' * a long', ' * comment', ' */', '// more', 'function f() {', '  return 1', '}'].join('\n')
    assert.equal(find(text, 'f')?.lines, 3)
  })

  test('a method is named Class.method and a constructor Class.constructor', () => {
    const text = 'class Box {\n  constructor() {\n    this.v = 1\n  }\n  get() {\n    return 1\n  }\n}'
    assert.ok(find(text, 'Box.constructor'))
    assert.ok(find(text, 'Box.get'))
  })

  test('a private method is named Class.#name', () => {
    assert.ok(find('class Box {\n  #secret() {\n    return 1\n  }\n}', 'Box.#secret'))
  })

  test('an arrow assigned to a const is measured under the const name', () => {
    assert.ok(find('const compute = (a: number) => {\n  return a\n}', 'compute'))
  })

  test('a long function passed as an argument is measured', () => {
    const body = Array.from({ length: 30 }, (_, index) => `  step(${index})`).join('\n')
    const measured = measure(`items.forEach((item) => {\n${body}\n})`)
    assert.equal(measured.filter((item) => item.lines > MAX_FUNCTION_LINES).length, 1)
  })

  test('a short function passed as an argument is not over the limit', () => {
    const measured = measure('items.forEach((item) => {\n  step(item)\n})')
    assert.equal(measured.filter((item) => item.lines > MAX_FUNCTION_LINES).length, 0)
  })

  test('a nested named function is measured and also counted in its parent', () => {
    const measured = measure('function outer() {\n  function inner() {\n    return 1\n  }\n  return inner\n}')
    assert.equal(measured.find((item) => item.name === 'inner')?.lines, 3)
    assert.equal(measured.find((item) => item.name === 'outer')?.lines, 6)
  })

  test('an object-literal method is named after the variable holding the literal', () => {
    assert.ok(find('const Validation = {\n  install() {\n    return 1\n  }\n}', 'Validation.install'))
  })

  test('an overload signature without a body is ignored', () => {
    const measured = measure('function over(a: number): number\nfunction over(a: string): string\nfunction over(a: unknown) {\n  return a\n}')
    assert.equal(measured.filter((item) => item.name === 'over').length, 1)
  })

  test('duplicate names in one file get #2', () => {
    const measured = measure('function dup() {\n  return 1\n}\nfunction dup() {\n  return 2\n}')
    assert.deepEqual(measured.map((item) => item.name), ['dup', 'dup#2'])
  })

  test('an accessor is measured', () => {
    assert.ok(find('class Box {\n  get size() {\n    return 1\n  }\n}', 'Box.get size'))
  })

  test('a default-exported anonymous function is named <default>', () => {
    assert.ok(find('export default function () {\n  return 1\n}', '<default>'))
  })
})
