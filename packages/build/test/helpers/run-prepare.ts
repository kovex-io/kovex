// Evaluates the source text `generatePrepare` emits, the way the artifacts module does, and proves what came out.
import assert from 'node:assert/strict'
import { record } from '../../../../test-support/values.ts'

export type Prepared = Record<string, unknown> | undefined
export type PrepareFunction = (input: unknown) => Prepared

const NOT_A_FUNCTION = 'the generated prepare source did not evaluate to a function'

export function compilePrepare(code: string): PrepareFunction {
  const compiled: unknown = new Function(`return (${code})`)()
  if (typeof compiled !== 'function') assert.fail(NOT_A_FUNCTION)
  return (input) => {
    const output: unknown = compiled(input)
    return output === undefined ? undefined : record(output)
  }
}

export const runPrepare = (code: string, input: unknown): Prepared => compilePrepare(code)(input)
