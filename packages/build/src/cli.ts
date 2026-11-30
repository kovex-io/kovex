#!/usr/bin/env node
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { extname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runCli, type CliCommand, type CliIo } from './commands/command.ts'
import { createBuildCommand, type BuildCommandDeps } from './commands/build-command.ts'
import { createDevCommand } from './commands/dev-command.ts'
import { typecheckProject, type TypecheckDeps } from './commands/project-typecheck.ts'
import { systemClock } from './dev/system.ts'
import type { SignalSource } from './dev/ports.ts'
import { isPortFree } from './dev/port-availability.ts'
import { PROBE_HOSTS, USER_ARGV_START } from './dev/constants.ts'

import { createInterface } from 'node:readline/promises'
import { createReadlinePrompt, NoPrompt } from './commands/prompt.ts'

// The only file that binds the process: real output, real signals, and the exit code.
// This file runs as .ts from source and as .js once built; a module beside it has the same extension.
function siblingModule(name: string): string {
  return fileURLToPath(new URL(`${name}${extname(fileURLToPath(import.meta.url))}`, import.meta.url))
}

const CHILD_MAIN = siblingModule('./dev/child-main')

const io: CliIo = {
  out: (line) => console.log(line),
  err: (line) => console.error(line)
}

const processSignals: SignalSource = {
  on: (signal, listener) => {
    process.on(signal, listener)
  },
  off: (signal, listener) => {
    process.off(signal, listener)
  }
}

// The build pulls in the framework and esbuild; loading it only for `kovex build` keeps `kovex dev` lean.
const loadBuild: BuildCommandDeps['build'] = async (options) => (await import('./build.ts')).build(options)

const openTerminal = () => createInterface({ input: process.stdin, output: process.stdout })

const typecheckDeps: TypecheckDeps = {
  exists: existsSync,
  run: (bin, args, cwd) => spawnSync(bin, [...args], { cwd, encoding: 'utf8' })
}

const entryDeps = { cwd: process.cwd(), exists: existsSync }

const commands: readonly CliCommand[] = [
  createBuildCommand({ ...entryDeps, build: loadBuild, typecheck: (entry) => typecheckProject(entry, typecheckDeps) }),
  createDevCommand({
    ...entryDeps,
    spawn,
    clock: systemClock,
    signals: processSignals,
    execPath: process.execPath,
    childMain: CHILD_MAIN,
    isPortFree: isPortFree(PROBE_HOSTS),
    color: process.stdout.isTTY === true,
    prompt: process.stdin.isTTY ? createReadlinePrompt(openTerminal) : NoPrompt,
    env: process.env
  })
]

function main(): Promise<number> {
  return runCli(process.argv.slice(USER_ARGV_START), commands, io)
}

function drained(stream: NodeJS.WriteStream): Promise<void> {
  return new Promise((resolve) => stream.write('', () => resolve()))
}

// A module the build imported may hold the event loop open (a listening server, a timer), so the process
// is ended explicitly, after everything already printed has been written.
const exitCode = await main()
await Promise.all([drained(process.stdout), drained(process.stderr)])
process.exit(exitCode)
