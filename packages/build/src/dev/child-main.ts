// The dev child process: the only dev module that reads argv and exits the process.
import { parseArgs } from 'node:util'
import { CliOption, parsePortOption } from '../cli-flags.ts'
import { ExitCode, MAX_HOT_RELOADS, MAX_HOT_RELOADS_ENV, USER_ARGV_START } from './constants.ts'
import { installShutdown } from './child-shutdown.ts'
import { composeDevChild } from './compose.ts'
import { isRepeatableStartupFailure } from './startup-failure.ts'
import { colorEnabled } from '@kovex/core/internal'

const CHILD_ARGS = process.argv.slice(USER_ARGV_START)

const CHILD_OPTIONS = {
  [CliOption.Entry]: { type: 'string' },
  [CliOption.Port]: { type: 'string' },
  [CliOption.NoTypecheck]: { type: 'boolean', default: false }
} as const

const ChildMainMessage = {
  missingOption: (option: string): string => `missing --${option}`,
  invalidHotReloads: (env: string, value: string): string => `${env} must be a positive integer, got "${value}"`
} as const

function requireOption(value: string | undefined, option: string): string {
  if (value === undefined) throw new Error(ChildMainMessage.missingOption(option))
  return value
}

function maxHotReloadsFrom(value: string | undefined): number {
  if (value === undefined) return MAX_HOT_RELOADS
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed < 1) throw new Error(ChildMainMessage.invalidHotReloads(MAX_HOT_RELOADS_ENV, value))
  return parsed
}

async function main(): Promise<void> {
  const { values } = parseArgs({ args: CHILD_ARGS, options: CHILD_OPTIONS, strict: true })
  const child = composeDevChild({
    entry: requireOption(values[CliOption.Entry], CliOption.Entry),
    port: parsePortOption(requireOption(values[CliOption.Port], CliOption.Port)),
    typecheck: !values[CliOption.NoTypecheck],
    maxHotReloads: maxHotReloadsFrom(process.env[MAX_HOT_RELOADS_ENV]),
    write: (line) => process.stdout.write(line),
    color: colorEnabled(process.stdout, process.env),
    exit: (code) => process.exit(code)
  })
  installShutdown({ signals: process, stop: () => child.stop(), exit: (code) => process.exit(code) })
  await child.start()
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(isRepeatableStartupFailure(error) ? ExitCode.Usage : ExitCode.Failure)
})
