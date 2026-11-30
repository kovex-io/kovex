import { parseArgs } from 'node:util'
import { resolve } from 'node:path'
import type { BuildOptions, BuildResult } from '../build.ts'
import { CliOption, singlePositional } from '../cli-flags.ts'
import { ExitCode } from '../exit-code.ts'
import { toError, UsageError } from '../errors.ts'
import type { CliCommand, CliIo } from './command.ts'
import { resolveEntry, type EntryPathDeps } from './entry-path.ts'

export const BUILD_USAGE = 'Usage: kovex build <entry> [--out <dir>] [--no-minify] [--no-typecheck]'
const BUILD_COMMAND_NAME = 'build'
const DEFAULT_OUT_DIR = 'dist'
const BYTES_PER_KB = 1024
const CAUSE_PREFIX = 'Caused by: '
const FAST_STATUS = 'fast'
const GENERIC_STATUS = 'generic'

export interface BuildSummary {
  readonly outfile: string
  readonly bytes: number
  readonly gzipBytes: number
  readonly routes: readonly { readonly schemas: readonly unknown[] }[]
  readonly report: readonly { readonly key: string; readonly status: string; readonly reason?: string }[]
}

// Throws when the project does not typecheck. Injected so the command can be tested without a compiler.
export type TypecheckProject = (entry: string) => void

export interface BuildCommandDeps extends EntryPathDeps {
  build(options: BuildOptions): Promise<BuildResult>
  typecheck?: TypecheckProject
}

interface BuildRequest {
  readonly entry: string
  readonly outDir: string
  readonly minify: boolean
  readonly typecheck: boolean
}

const SKIP_TYPECHECK: TypecheckProject = () => undefined

const BUILD_OPTIONS = {
  [CliOption.Out]: { type: 'string', short: 'o', default: DEFAULT_OUT_DIR },
  [CliOption.NoMinify]: { type: 'boolean', default: false },
  [CliOption.NoTypecheck]: { type: 'boolean', default: false }
} as const

function toKb(bytes: number): number {
  return Math.round(bytes / BYTES_PER_KB)
}

function formatGeneric(entry: BuildSummary['report'][number]): string {
  return entry.reason === undefined ? `generic: ${entry.key}` : `generic: ${entry.key} (${entry.reason})`
}

export function formatBuildSummary(summary: BuildSummary): string[] {
  const schemas = summary.routes.reduce((total, route) => total + route.schemas.length, 0)
  const fast = summary.report.filter((entry) => entry.status === FAST_STATUS).length
  const generic = summary.report.filter((entry) => entry.status === GENERIC_STATUS)
  return [
    `built ${summary.outfile}  ${toKb(summary.bytes)} kB (${toKb(summary.gzipBytes)} kB gzip)`,
    `${summary.routes.length} routes, ${schemas} schemas`,
    `fast path: ${fast} of ${schemas} schema parts`,
    ...generic.map(formatGeneric)
  ]
}

export function summaryOf(result: BuildResult): BuildSummary {
  return {
    outfile: result.outfile,
    bytes: result.bytes,
    gzipBytes: result.gzipBytes,
    routes: result.manifest.routes,
    report: result.report
  }
}

function parseRequest(argv: readonly string[], deps: EntryPathDeps): BuildRequest | undefined {
  const { values, positionals } = parseOptions(argv)
  const given = singlePositional(positionals)
  if (given === undefined) return undefined
  const entry = resolveEntry(given, deps)
  return { entry, outDir: resolve(values[CliOption.Out]), minify: !values[CliOption.NoMinify], typecheck: !values[CliOption.NoTypecheck] }
}

function parseOptions(argv: readonly string[]) {
  try {
    return parseArgs({ args: [...argv], options: BUILD_OPTIONS, allowPositionals: true, strict: true })
  } catch (error: unknown) {
    throw new UsageError(toError(error).message)
  }
}

function reportFailure(io: CliIo, error: Error): void {
  io.err(error.message)
  if (error.cause instanceof Error) io.err(`${CAUSE_PREFIX}${error.cause.message}`)
}

export function createBuildCommand(deps: BuildCommandDeps): CliCommand {
  return {
    name: BUILD_COMMAND_NAME,
    usage: BUILD_USAGE,
    async run(argv, io) {
      const request = parseOrReport(argv, deps, io)
      if (request === undefined) return ExitCode.Usage
      try {
        if (request.typecheck) (deps.typecheck ?? SKIP_TYPECHECK)(request.entry)
        const result = await deps.build({ entry: request.entry, outDir: request.outDir, minify: request.minify })
        for (const line of formatBuildSummary(summaryOf(result))) io.out(line)
        return ExitCode.Ok
      } catch (error: unknown) {
        reportFailure(io, toError(error))
        return ExitCode.Failure
      }
    }
  }
}

function parseOrReport(argv: readonly string[], deps: EntryPathDeps, io: CliIo): BuildRequest | undefined {
  try {
    const request = parseRequest(argv, deps)
    if (request === undefined) io.err(BUILD_USAGE)
    return request
  } catch (error: unknown) {
    if (!(error instanceof UsageError)) throw error
    io.err(error.message)
    io.err(BUILD_USAGE)
    return undefined
  }
}
