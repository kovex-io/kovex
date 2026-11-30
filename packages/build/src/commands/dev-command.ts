import { parseArgs } from 'node:util'
import { CliOption, flag, parsePortOption, singlePositional } from '../cli-flags.ts'
import { ExitCode } from '../exit-code.ts'
import { DEFAULT_PORT } from '../port.ts'
import { toError, UsageError } from '../errors.ts'
import { Supervisor } from '../dev/supervisor.ts'
import { findFreePort, type PortProbe } from '../dev/port-availability.ts'
import { PromptCancelledError, type Prompt } from './prompt.ts'
import { resolveEntry, type EntryPathDeps } from './entry-path.ts'
import { DEV_PORT_SCAN_LIMIT, DEVELOPMENT_MODE, DocsToggle, FORCE_COLOR_ENV, NODE_ENV_VARIABLE } from '../dev/constants.ts'

import type { Clock, SignalSource, SpawnFn } from '../dev/ports.ts'
import type { CliCommand, CliIo } from './command.ts'

const FORCE_ON = '1'
const FORCE_OFF = '0'

export const DEV_USAGE = 'Usage: kovex dev <entry> [--port <n>] [--no-typecheck] [--docs | --no-docs]'
const DEV_COMMAND_NAME = 'dev'

export interface DevCommandDeps extends EntryPathDeps {
  spawn: SpawnFn
  clock: Clock
  signals: SignalSource
  execPath: string
  childMain: string
  isPortFree: PortProbe
  // Passed to the child as FORCE_COLOR, because the child's stdout is a pipe and cannot see the terminal.
  color: boolean
  prompt: Prompt
  // What the child inherits; the command adds its own variables on top.
  env: Readonly<Record<string, string | undefined>>
}

interface DevRequest {
  readonly entry: string
  readonly port: number
  readonly typecheck: boolean
  readonly docs?: boolean
}

const DEV_OPTIONS = {
  [CliOption.Port]: { type: 'string', default: String(DEFAULT_PORT) },
  [CliOption.NoTypecheck]: { type: 'boolean', default: false },
  [CliOption.Docs]: { type: 'boolean' },
  [CliOption.NoDocs]: { type: 'boolean', default: false },
} as const

const DOCS_FLAGS_CONFLICT = `${flag(CliOption.Docs)} and ${flag(CliOption.NoDocs)} cannot be used together`

// Docs follow the environment unless a flag decides: undefined means "no preference".
function docsPreference(docs: boolean | undefined, noDocs: boolean): boolean | undefined {
  if (docs === true && noDocs) throw new UsageError(DOCS_FLAGS_CONFLICT)
  if (noDocs) return false
  return docs
}

function parseOptions(argv: readonly string[]) {
  try {
    return parseArgs({ args: [...argv], options: DEV_OPTIONS, allowPositionals: true, strict: true })
  } catch (error: unknown) {
    throw new UsageError(toError(error).message)
  }
}

function parseRequest(argv: readonly string[], deps: EntryPathDeps): DevRequest | undefined {
  const { values, positionals } = parseOptions(argv)
  const given = singlePositional(positionals)
  if (given === undefined) return undefined
  return {
    entry: resolveEntry(given, deps),
    port: parsePortOption(values[CliOption.Port]),
    typecheck: !values[CliOption.NoTypecheck],
    docs: docsPreference(values[CliOption.Docs], values[CliOption.NoDocs]),
  }
}

function parseOrReport(argv: readonly string[], deps: EntryPathDeps, io: CliIo): DevRequest | undefined {
  try {
    const request = parseRequest(argv, deps)
    if (request === undefined) io.err(DEV_USAGE)
    return request
  } catch (error: unknown) {
    if (!(error instanceof UsageError)) throw error
    io.err(error.message)
    io.err(DEV_USAGE)
    return undefined
  }
}

// The supervisor runs the dev child as its own process, so a crash or a restart request never ends `kovex dev`.
function childArgs(request: DevRequest, childMain: string): string[] {
  const typecheckArgs = request.typecheck ? [] : [flag(CliOption.NoTypecheck)]
  return [
    childMain,
    flag(CliOption.Entry),
    request.entry,
    flag(CliOption.Port),
    String(request.port),
    ...typecheckArgs
  ]
}

// A taken port is never silently replaced: the user is asked, or told which port to pass.
async function resolvePort(requested: number, deps: DevCommandDeps, io: CliIo): Promise<number | undefined> {
  if (await deps.isPortFree(requested)) return requested
  const next = await findFreePort(requested + 1, deps.isPortFree, DEV_PORT_SCAN_LIMIT)
  if (next === undefined) {
    io.err(PortMessage.noFreePort(requested))
    return undefined
  }
  if (await deps.prompt.confirm(PortMessage.askToUseNext(requested, next))) return next
  io.err(PortMessage.suggestNext(requested, next))
  return undefined
}

const PORT_CANCELLED = 'cancelled'

// What the person reads when the requested port is taken.
const PortMessage = {
  noFreePort: (requested: number) => `Port ${requested} is in use, and no free port was found after it`,
  askToUseNext: (requested: number, next: number) => `Port ${requested} is in use. Use port ${next} instead?`,
  suggestNext: (requested: number, next: number) => `Port ${requested} is in use. Free it, or run: kovex dev <entry> --port ${next}`
} as const

// Ctrl+C at the question is the person leaving, so it ends the command quietly with the interrupt code.
async function resolvePortOrCancel(requested: number, deps: DevCommandDeps, io: CliIo): Promise<number | undefined | typeof PORT_CANCELLED> {
  try {
    return await resolvePort(requested, deps, io)
  } catch (error: unknown) {
    if (error instanceof PromptCancelledError) return PORT_CANCELLED
    throw error
  }
}

export function createDevCommand(deps: DevCommandDeps): CliCommand {
  return {
    name: DEV_COMMAND_NAME,
    usage: DEV_USAGE,
    async run(argv, io) {
      const parsed = parseOrReport(argv, deps, io)
      if (parsed === undefined) return ExitCode.Usage
      const port = await resolvePortOrCancel(parsed.port, deps, io)
      if (port === PORT_CANCELLED) return ExitCode.Interrupted
      if (port === undefined) return ExitCode.Usage
      return superviseChild({ ...parsed, port }, deps, io)
    }
  }
}

function childEnvironment(request: DevRequest, deps: DevCommandDeps): NodeJS.ProcessEnv {
  return {
    ...deps.env,
    [NODE_ENV_VARIABLE]: deps.env[NODE_ENV_VARIABLE] ?? DEVELOPMENT_MODE,
    [FORCE_COLOR_ENV]: deps.color ? FORCE_ON : FORCE_OFF,
    ...docsEnvironment(request.docs),
  }
}

// Docs follow the environment unless a flag decides, so no variable is set when neither flag is given.
function docsEnvironment(docs: boolean | undefined): NodeJS.ProcessEnv {
  if (docs === undefined) return {}
  return { [DocsToggle.Variable]: docs ? DocsToggle.On : DocsToggle.Off }
}

function superviseChild(request: DevRequest, deps: DevCommandDeps, io: CliIo): Promise<number> {
  const supervisor = new Supervisor({
    command: deps.execPath,
    args: childArgs(request, deps.childMain),
    spawnOptions: { cwd: deps.cwd, env: childEnvironment(request, deps) },
    spawn: deps.spawn,
    clock: deps.clock,
    signals: deps.signals,
    onOutput: (line) => io.out(line)
  })
  supervisor.start()
  return supervisor.done
}
