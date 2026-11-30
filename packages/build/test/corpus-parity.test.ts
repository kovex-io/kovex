import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { FastPathPartChecker, GenericPartChecker, RequestPart, ValidatorCache, type PartChecker, type PartRequest, type PartResult } from '../../core/src/plugins/validation/validation.ts'
import { generatePrepare } from '../src/validators/prepare.ts'
import { CORPUS_SETTINGS, SCHEMA_CORPUS, type CorpusEntry } from './fixtures/schema-corpus.ts'
import { compilePrepare } from './helpers/run-prepare.ts'

const ROUTE_KEY = 'CORPUS /entry'
const UNUSED_KEY = 'never-asked'
const REORDERED_ENTRY = 'keys given out of schema order'
const OPTIONAL_ENTRY = 'optional nested object'
// As measured, 33 of the 37 corpus entries have a fast path; fewer means the fast path lost a shape.
const MIN_SUPPORTED = 33
const REORDERED_INPUT = { b: 1, a: 'x' }

interface CompiledEntry {
  readonly entry: CorpusEntry
  readonly fast: PartChecker
  readonly generic: PartChecker
  readonly prepare: (input: unknown) => Record<string, unknown> | undefined
}

// Coerced exactly as generateArtifacts decides: params and query coerce, the body does not.
const coerceFor = (entry: CorpusEntry): boolean => entry.part !== 'body'

const isContainer = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

// The PrepareFn contract: the same value, the same keys in the same order and the same prototypes, at every depth.
function assertSameShape(fast: unknown, generic: unknown, where: string): void {
  assert.deepStrictEqual(fast, generic, where)
  if (!isContainer(fast) || !isContainer(generic)) return
  assert.deepStrictEqual(Object.keys(fast), Object.keys(generic), `${where}: key order`)
  assert.equal(Object.getPrototypeOf(fast), Object.getPrototypeOf(generic), `${where}: prototype`)
  for (const key of Object.keys(fast)) assertSameShape(fast[key], generic[key], `${where}/${key}`)
}

// A query or params object arrives without a prototype; a parsed body arrives with one. Both are checked.
function bothPrototypeKinds(input: unknown): readonly unknown[] {
  return isContainer(input) && !Array.isArray(input) ? [input, Object.assign(Object.create(null), input)] : [input]
}

function compile(entry: CorpusEntry): CompiledEntry | undefined {
  const cache = new ValidatorCache()
  const settings = { ...CORPUS_SETTINGS, coerce: coerceFor(entry) }
  const generic = new GenericPartChecker(settings, cache)
  const result = generatePrepare(entry.schema, { coerce: coerceFor(entry) })
  if (!result.ok) return undefined
  const prepare = compilePrepare(result.code)
  const lookup = { prepare: (key: string) => (key === UNUSED_KEY ? undefined : prepare) }
  return { entry, fast: new FastPathPartChecker(generic, lookup, settings, cache), generic, prepare }
}

const request = (entry: CorpusEntry, original: unknown): PartRequest => ({ part: entry.part, schema: entry.schema, original, artifactKey: `${ROUTE_KEY}#${entry.part}`, textValues: entry.part !== RequestPart.Body })
const outcome = (checker: PartChecker, entry: CorpusEntry, input: unknown): PartResult => checker.check(request(entry, input))

describe('corpus-wide fast-path parity', () => {
  const supported = SCHEMA_CORPUS.map((entry) => ({ entry, compiled: compile(entry) })).filter((row) => row.compiled !== undefined)

  test('the corpus has entries on both paths, so the parity check is not vacuous', () => {
    assert.ok(supported.length >= MIN_SUPPORTED)
    assert.ok(supported.length < SCHEMA_CORPUS.length)
  })

  test('every supported entry gives exactly the generic result: values, key order, prototypes and error paths', () => {
    for (const { entry, compiled } of supported) {
      if (compiled === undefined) continue
      for (const given of [...entry.valid, ...entry.invalid]) {
        for (const input of bothPrototypeKinds(given)) {
          const fast = outcome(compiled.fast, entry, input)
          const generic = outcome(compiled.generic, entry, input)
          const where = `${entry.name}: ${JSON.stringify(given)}`
          assert.deepStrictEqual(fast.errors, generic.errors, where)
          assertSameShape(fast.value, generic.value, where)
        }
      }
    }
  })

  test('the fast path answers the reordered input itself, so the order check is not vacuous', () => {
    const row = supported.find(({ entry }) => entry.name === REORDERED_ENTRY)
    assert.ok(row?.compiled)
    const prepared = row.compiled.prepare(REORDERED_INPUT)
    assert.ok(prepared !== undefined, 'the fast path handles the reordered input')
    assert.deepStrictEqual(Object.keys(prepared), ['b', 'a'])
  })

  test('an optional key given as undefined is answered as the generic path answers it', () => {
    const row = supported.find(({ entry }) => entry.name === OPTIONAL_ENTRY)
    assert.ok(row?.compiled)
    const input = { profile: undefined }
    const fast = outcome(row.compiled.fast, row.entry, input)
    const generic = outcome(row.compiled.generic, row.entry, input)
    assert.deepStrictEqual(fast.errors, generic.errors)
    assertSameShape(fast.value, generic.value, OPTIONAL_ENTRY)
    assert.deepStrictEqual(Object.keys(row.compiled.prepare(input) ?? {}), ['profile'])
  })

  test('a rejected entry falls back to the generic answer (no fast path is built for it)', () => {
    const rejected = SCHEMA_CORPUS.filter((entry) => compile(entry) === undefined)
    assert.ok(rejected.length > 0)
    for (const entry of rejected) {
      const checker = new GenericPartChecker({ ...CORPUS_SETTINGS, coerce: coerceFor(entry) }, new ValidatorCache())
      for (const input of entry.valid) assert.equal(outcome(checker, entry, input).errors.length, 0, entry.name)
    }
  })

  test('a lookup miss on the fast path is answered by the generic path', () => {
    const entry = SCHEMA_CORPUS.find((candidate) => compile(candidate) !== undefined)
    assert.ok(entry)
    const cache = new ValidatorCache()
    const settings = { ...CORPUS_SETTINGS, coerce: coerceFor(entry) }
    const generic = new GenericPartChecker(settings, cache)
    const miss = new FastPathPartChecker(generic, { prepare: () => undefined }, settings, cache)
    for (const input of [...entry.valid, ...entry.invalid]) {
      assert.deepEqual(outcome(miss, entry, input), outcome(generic, entry, input))
    }
  })
})
