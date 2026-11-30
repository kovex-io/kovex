import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { findUnsafeTypes, UnsafeRule, type UnsafeRule as Rule } from '../../../../test-support/guards/unsafe-types.ts'
import { parseSource } from '../../../../test-support/guards/parse.ts'

const scan = (text: string, isTestFile = false) => findUnsafeTypes(parseSource('sample.ts', text), { isTestFile }).map((item) => item.rule)
const flags = (text: string, rule: Rule, isTestFile = false) => scan(text, isTestFile).includes(rule)

describe('unsafe-types scanner: flagged', () => {
  test('any in a type position, including any[] and generic arguments', () => {
    assert.ok(flags('const a: any = 1', UnsafeRule.Any))
    assert.ok(flags('const b: any[] = []', UnsafeRule.Any))
    assert.ok(flags('const c: Record<string, any> = {}', UnsafeRule.Any))
  })

  test('a double assertion through unknown', () => {
    assert.ok(flags('const d = x as unknown as number', UnsafeRule.DoubleAssertion))
  })

  test('a plain as-assertion is reported', () => {
    assert.deepEqual(scan('const x = y as Foo'), [UnsafeRule.Assertion])
  })

  test('a double assertion is reported once', () => {
    assert.deepEqual(scan('const d = x as unknown as number'), [UnsafeRule.DoubleAssertion])
  })

  test('a non-null assertion', () => {
    assert.ok(flags('const e = map.get(key)!', UnsafeRule.NonNull))
  })

  test('@ts-ignore', () => {
    assert.ok(flags('// @ts-ignore\nconst f = 1', UnsafeRule.TsIgnore))
  })

  test('an angle-bracket assertion is found', () => {
    assert.ok(flags('const x = <Foo>value', UnsafeRule.Assertion))
  })

  test('@ts-nocheck is found', () => {
    assert.ok(flags('// @ts-nocheck', UnsafeRule.TsIgnore))
  })

  test('a definite assignment assertion is found', () => {
    assert.ok(flags('class A { name!: string }', UnsafeRule.NonNull))
  })

  test('@ts-expect-error in source files, always', () => {
    assert.ok(flags('// @ts-expect-error\nconst g = 1', UnsafeRule.TsExpectError))
  })

  test('@ts-expect-error in a test file without a reason', () => {
    assert.ok(flags('// @ts-expect-error\nconst h = 1', UnsafeRule.TsExpectError, true))
  })

  test('the banned types Function, object and {}', () => {
    assert.ok(flags('const i: Function = () => 1', UnsafeRule.BannedType))
    assert.ok(flags('const j: object = {}', UnsafeRule.BannedType))
    assert.ok(flags('const k: {} = {}', UnsafeRule.BannedType))
  })

  test('a function whose declared return type is unknown', () => {
    assert.ok(flags('function l(): unknown { return 1 }', UnsafeRule.UnknownReturn))
    assert.ok(flags('async function m(): Promise<unknown> { return 1 }', UnsafeRule.UnknownReturn))
  })

  test('a property typed unknown', () => {
    assert.ok(flags('class N { value: unknown = 1 }', UnsafeRule.UnknownMember))
    assert.ok(flags('type O = { value: unknown }', UnsafeRule.UnknownMember))
  })
})

describe('unsafe-types scanner: allowed', () => {
  test('as const is not reported', () => {
    assert.deepEqual(scan("const kinds = ['a', 'b'] as const"), [])
  })

  test('as const and satisfies are not flagged', () => {
    assert.deepEqual(scan("const p = { a: 1 } as const\nconst q = { b: 2 } satisfies { b: number }"), [])
  })

  test('catch (error: unknown) is not flagged', () => {
    assert.deepEqual(scan('try { run() } catch (error: unknown) { log(error) }'), [])
  })

  test('a parameter typed unknown is not flagged', () => {
    assert.deepEqual(scan('function r(value: unknown) { return value }'), [])
  })

  test('a type predicate over unknown is not flagged', () => {
    assert.deepEqual(scan('function s(value: unknown): value is string { return typeof value === "string" }'), [])
  })

  test('a test file may use ts-expect-error with a reason', () => {
    assert.deepEqual(scan('// @ts-expect-error: the compiler must reject this call\nconst u = call()', true), [])
  })

  test('a finding carries its line number', () => {
    const [finding] = findUnsafeTypes(parseSource('sample.ts', 'const a = 1\nconst b: any = 2'), { isTestFile: false })
    assert.equal(finding?.line, 2)
  })
})
