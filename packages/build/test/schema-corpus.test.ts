import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { GenericPartChecker, RequestPart, ValidatorCache } from '../../core/src/plugins/validation/validation.ts'
import { CORPUS_SETTINGS, SCHEMA_CORPUS, type CorpusEntry } from './fixtures/schema-corpus.ts'

const MIN_ENTRIES = 30
const MIN_INPUTS_PER_SIDE = 2
const MIN_VALID_EXAMPLES = 2
const ROUTE_KEY = 'CORPUS /entry'

const checker = new GenericPartChecker(CORPUS_SETTINGS, new ValidatorCache())

function errorsFor(entry: CorpusEntry, input: unknown): number {
  return checker.check({ part: entry.part, schema: entry.schema, original: input, artifactKey: `${ROUTE_KEY}#${entry.part}`, textValues: entry.part !== RequestPart.Body }).errors.length
}

describe('schema corpus', () => {
  test('the corpus has at least 30 entries with unique names', () => {
    assert.ok(SCHEMA_CORPUS.length >= MIN_ENTRIES, `only ${SCHEMA_CORPUS.length} entries`)
    const names = SCHEMA_CORPUS.map((entry) => entry.name)
    assert.equal(new Set(names).size, names.length)
  })

  test('every corpus entry has at least two valid and two invalid inputs (non-vacuity)', () => {
    const thin = SCHEMA_CORPUS.filter((entry) => entry.valid.length < MIN_VALID_EXAMPLES || entry.invalid.length < MIN_INPUTS_PER_SIDE).map((entry) => entry.name)
    assert.deepEqual(thin, [])
  })

  test('the generic path accepts every valid input and rejects every invalid input', () => {
    const wrong: string[] = []
    for (const entry of SCHEMA_CORPUS) {
      for (const input of entry.valid) if (errorsFor(entry, input) > 0) wrong.push(`${entry.name}: valid input rejected ${JSON.stringify(input)}`)
      for (const input of entry.invalid) if (errorsFor(entry, input) === 0) wrong.push(`${entry.name}: invalid input accepted ${JSON.stringify(input)}`)
    }
    assert.deepEqual(wrong, [])
  })
})
