import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { judge, ratchet, describeVerdict, PLACEHOLDER_REASON, type AllowEntry, type Finding } from '../../../../test-support/guards/allowlist.ts'
import { readAllowlist, writeAllowlist } from '../../../../test-support/guards/run.ts'
import { AllowlistExists, generateAllowlist, ratchetAllowlist } from '../../../../scripts/guard-allowlist.ts'

const LIMIT = 20
const REASON = 'the callback type is fixed by node:http'
const UNSAFE_LIMIT = 0

const finding = (file: string, name: string, value: number): Finding => ({ file, name, value })
const entry = (file: string, name: string, value: number, reason = REASON): AllowEntry => ({ file, name, value, reason })
const check = (findings: Finding[], allowed: AllowEntry[]) => judge(findings, allowed, { limit: LIMIT, maxEntries: allowed.length })

describe('allowlist judge', () => {
  test('a finding without an entry is added', () => {
    assert.equal(check([finding('a.ts', 'f', 30)], []).added.length, 1)
  })

  test('a finding above its allowed value is grown', () => {
    assert.equal(check([finding('a.ts', 'f', 31)], [entry('a.ts', 'f', 30)]).grown.length, 1)
  })

  test('a finding below its allowed value must be ratcheted', () => {
    assert.equal(check([finding('a.ts', 'f', 25)], [entry('a.ts', 'f', 30)]).notRatcheted.length, 1)
  })

  test('an entry whose finding is gone is stale', () => {
    assert.equal(check([], [entry('a.ts', 'f', 30)]).stale.length, 1)
  })

  test('an entry whose function is now at or under the limit must be removed', () => {
    assert.equal(check([finding('a.ts', 'f', LIMIT)], [entry('a.ts', 'f', 30)]).mustRemove.length, 1)
  })

  test('an entry without a reason is invalid', () => {
    assert.ok(check([finding('a.ts', 'f', 30)], [entry('a.ts', 'f', 30, '')]).invalid.length > 0)
  })

  test('an entry with the placeholder reason is rejected', () => {
    const verdict = check([finding('a.ts', 'f', 30)], [entry('a.ts', 'f', 30, `${PLACEHOLDER_REASON}, 2026-11-11`)])
    assert.deepEqual(verdict.invalid, ['a.ts f: replace the generated reason with why this entry is sound'])
  })

  test('duplicate and unsorted entries are invalid', () => {
    const duplicate = check([finding('a.ts', 'f', 30)], [entry('a.ts', 'f', 30), entry('a.ts', 'f', 30)])
    const unsorted = check([finding('a.ts', 'f', 30), finding('b.ts', 'g', 30)], [entry('b.ts', 'g', 30), entry('a.ts', 'f', 30)])
    assert.ok(duplicate.invalid.length > 0)
    assert.ok(unsorted.invalid.length > 0)
  })

  test('more entries than maxEntries is invalid', () => {
    const verdict = judge([finding('a.ts', 'f', 30)], [entry('a.ts', 'f', 30)], { limit: LIMIT, maxEntries: 0 })
    assert.ok(verdict.invalid.some((message) => message.includes('maxEntries is 0 but the list has 1 entries')))
  })

  test('an allowlist whose maxEntries is above its entry count is a problem', () => {
    const verdict = judge([], [entry('a.ts', 'f', 30)], { limit: LIMIT, maxEntries: 2 })
    assert.ok(verdict.invalid.some((problem) => problem.includes('maxEntries is 2 but the list has 1 entries')))
  })

  test('ratchet lowers values and removes fixed entries but never adds one', () => {
    const next = ratchet(
      [finding('a.ts', 'f', 25), finding('b.ts', 'g', 40)],
      [entry('a.ts', 'f', 30), entry('b.ts', 'g', 30), entry('c.ts', 'h', 30)],
      LIMIT
    )
    assert.deepEqual(next.map((item) => [item.file, item.value]), [['a.ts', 25], ['b.ts', 30]])
  })

  test('describe names the file, the function and both numbers', () => {
    const lines = describeVerdict(check([finding('a.ts', 'f', 31)], [entry('a.ts', 'f', 30)]))
    assert.ok(lines.some((line) => line.includes('a.ts') && line.includes('f') && line.includes('31') && line.includes('30')))
  })
})

describe('guard-allowlist script', () => {
  let dir = ''
  const target = (findings: Finding[]) => ({ allowlist: 'sample.allowlist.json', findings: () => findings, limit: UNSAFE_LIMIT })

  test.beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kovex-guard-allowlist-'))
  })

  test.afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  test('--write creates a missing allowlist with the placeholder reason', () => {
    const path = join(dir, 'new.json')
    generateAllowlist(target([finding('a.ts', 'any', 1)]), path)
    assert.deepEqual(readAllowlist(path), { maxEntries: 1, entries: [entry('a.ts', 'any', 1, PLACEHOLDER_REASON)] })
  })

  test('--write refuses when the allowlist exists', () => {
    const path = join(dir, 'existing.json')
    const before = { maxEntries: 1, entries: [entry('a.ts', 'any', 1)] }
    writeAllowlist(path, before)
    assert.throws(() => generateAllowlist(target([finding('a.ts', 'any', 1), finding('b.ts', 'any', 2)]), path), AllowlistExists)
    assert.deepEqual(readAllowlist(path), before)
  })

  test('--ratchet removes fixed entries and adds none', () => {
    const path = join(dir, 'ratchet.json')
    writeAllowlist(path, { maxEntries: 2, entries: [entry('a.ts', 'any', 1), entry('b.ts', 'any', 3, 'kept reason')] })
    ratchetAllowlist(target([finding('b.ts', 'any', 2), finding('c.ts', 'any', 5)]), path)
    assert.deepEqual(readAllowlist(path), { maxEntries: 1, entries: [entry('b.ts', 'any', 2, 'kept reason')] })
  })
})
