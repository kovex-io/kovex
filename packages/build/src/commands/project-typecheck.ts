import { join } from 'node:path'
import { NODE_MODULES_DIR } from '../dev/constants.ts'
import { findProjectRoot } from '../dev/project-root.ts'
import { resolveTscBin } from '../dev/tsc-bin.ts'

const TSCONFIG_FILE = 'tsconfig.json'
const TSC_ARGS = ['--noEmit', '-p'] as const
const PASSED_STATUS = 0

export interface TypecheckRunResult {
  status: number | null
  stdout: string
  stderr: string
  error?: Error
}

export interface TypecheckDeps {
  exists: (path: string) => boolean
  run: (bin: string, args: readonly string[], cwd: string) => TypecheckRunResult
}

export const TypecheckMessage = {
  tscMissing: (root: string) => `TypeScript (tsc) was not found in ${join(root, NODE_MODULES_DIR)}. Install typescript or pass --no-typecheck.`,
  tsconfigMissing: (path: string) => `No ${TSCONFIG_FILE} at ${path}. Create one or pass --no-typecheck.`,
  couldNotStart: (bin: string, reason: string) => `Could not run ${bin}: ${reason}`,
  failed: (tsconfig: string, entry: string, output: string) =>
    `Typecheck of ${tsconfig} failed. This checks the whole project, not only the files reached from ${entry}. Fix the errors, narrow "include" in the tsconfig, or pass --no-typecheck.\n${output}`
} as const

// Type errors are a build failure: the bundle is never written from a project that does not typecheck.
export function typecheckProject(entry: string, deps: TypecheckDeps): void {
  const root = findProjectRoot(entry, deps.exists)
  const tsconfig = join(root, TSCONFIG_FILE)
  if (!deps.exists(tsconfig)) throw new Error(TypecheckMessage.tsconfigMissing(tsconfig))
  const bin = resolveTscBin(root, deps.exists)
  if (bin === undefined) throw new Error(TypecheckMessage.tscMissing(root))
  const result = deps.run(bin, [...TSC_ARGS, tsconfig], root)
  if (result.error !== undefined) throw new Error(TypecheckMessage.couldNotStart(bin, result.error.message), { cause: result.error })
  if (result.status !== PASSED_STATUS) throw new Error(TypecheckMessage.failed(tsconfig, entry, `${result.stdout}${result.stderr}`))
}
