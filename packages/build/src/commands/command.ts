import { asksForHelp, isHelpFlag, isVersionFlag } from '../cli-flags.ts'
import { toError } from '../errors.ts'
import { ExitCode } from '../exit-code.ts'
import { VERSION } from '../version.ts'

export interface CliIo {
  out(line: string): void
  err(line: string): void
}

// A command owns its arguments and returns its exit code; the registry only dispatches by name.
export interface CliCommand {
  readonly name: string
  readonly usage: string
  run(argv: readonly string[], io: CliIo): Promise<number>
}

export async function runCli(argv: readonly string[], commands: readonly CliCommand[], io: CliIo): Promise<number> {
  const [name, ...rest] = argv
  if (name !== undefined && isHelpFlag(name)) return printed(commands.map((command) => command.usage), io)
  if (name !== undefined && isVersionFlag(name)) return printed([VERSION], io)
  const command = commands.find((candidate) => candidate.name === name)
  if (command === undefined) {
    for (const candidate of commands) io.err(candidate.usage)
    return ExitCode.Usage
  }
  if (asksForHelp(rest)) return printed([command.usage], io)
  return runReported(command, rest, io)
}

// What the person asked to read goes to stdout and is a success, unlike usage printed for a mistake.
function printed(lines: readonly string[], io: CliIo): number {
  for (const line of lines) io.out(line)
  return ExitCode.Ok
}

// A command reports the failures it expects; anything else still ends as one line and a failure code, never a stack trace.
async function runReported(command: CliCommand, argv: readonly string[], io: CliIo): Promise<number> {
  try {
    return await command.run(argv, io)
  } catch (error: unknown) {
    io.err(toError(error).message)
    return ExitCode.Failure
  }
}
