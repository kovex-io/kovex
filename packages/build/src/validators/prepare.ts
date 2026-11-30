import { analyzeSchema } from './analyze.ts'
import { emitPrepare } from './emit.ts'

export type PrepareResult =
  | { ok: true; code: string }
  | { ok: false; reason: string }

export function generatePrepare(schema: unknown, options: { coerce: boolean }): PrepareResult {
  const analysis = analyzeSchema(schema, options)
  if (!analysis.ok) return analysis

  const code = emitPrepare(analysis.node, options.coerce)
  return { ok: true, code }
}