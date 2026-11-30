import { UsageError } from './errors.ts'
import { parsePort } from './port.ts'

// Option names as parseArgs sees them, without the leading dashes.
export const CliOption = {
  Out: 'out',
  NoMinify: 'no-minify',
  Help: 'help',
  Port: 'port',
  NoTypecheck: 'no-typecheck',
  Entry: 'entry',
  Docs: 'docs',
  NoDocs: 'no-docs',
  Version: 'version',
} as const

export const FLAG_PREFIX = '--'
const HELP_SHORT_FLAG = '-h'
// parseArgs treats everything after this as a positional, so a flag after it asks for nothing.
const OPTIONS_END = '--'

export const CliMessage = {
  unexpectedArgument: (value: string) => `Unexpected argument: ${value}`,
  invalidPort: (option: string, text: string) => `invalid ${flag(option)} value "${text}"`
} as const

export function flag(option: string): string {
  return `${FLAG_PREFIX}${option}`
}

export function parsePortOption(text: string): number {
  const port = parsePort(text)
  if (port === undefined) throw new UsageError(CliMessage.invalidPort(CliOption.Port, text))
  return port
}

export function isHelpFlag(argument: string): boolean {
  return argument === flag(CliOption.Help) || argument === HELP_SHORT_FLAG
}

export function isVersionFlag(argument: string): boolean {
  return argument === flag(CliOption.Version)
}

export function asksForHelp(argv: readonly string[]): boolean {
  const end = argv.indexOf(OPTIONS_END)
  return (end < 0 ? argv : argv.slice(0, end)).some(isHelpFlag)
}

// A command takes one entry; a second positional is a mistake to name, never something to drop.
export function singlePositional(positionals: readonly string[]): string | undefined {
  const [first, extra] = positionals
  if (extra !== undefined) throw new UsageError(CliMessage.unexpectedArgument(extra))
  return first
}
