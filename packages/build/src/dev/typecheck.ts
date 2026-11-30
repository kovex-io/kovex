import {
  LINE_FEED,
  TYPECHECK_ARGS,
  TYPECHECK_PRETTY_FLAG,
  TYPECHECK_PREFIX,
  TYPECHECK_STOP_SIGNAL,
  TYPECHECK_STOP_TIMEOUT_MS
} from './constants.ts'
import type { ChildLike, Clock, SpawnFn } from './ports.ts'
import { formatClock } from '@kovex/core/internal'
import { forwardLines } from './line-buffer.ts'
import { terminate } from './terminate.ts'
import { resolveTscBin } from './tsc-bin.ts'

export { resolveTscBin }

export const TSC_MISSING_NOTE = 'TypeScript not found; skipping type checking'

export interface TypecheckRunner {
  start(): void
  stop(): Promise<void>
}

export const TypecheckMessage = {
  spawnFailed: (reason: string): string => `type checking could not start: ${reason}`
} as const

type WriteLine = (line: string) => void

function stamp(clock: Clock): string {
  return formatClock(clock.now())
}

export interface NullTypecheckOptions {
  write: WriteLine
  clock: Clock
  note: string
}

// Null Object: the server runs the same way whether or not type checking is available.
export class NullTypecheck implements TypecheckRunner {
  readonly #options: NullTypecheckOptions
  #noted = false

  constructor(options: NullTypecheckOptions) {
    this.#options = options
  }

  start(): void {
    if (this.#noted) return
    this.#noted = true
    this.#options.write(`${stamp(this.#options.clock)} ${TYPECHECK_PREFIX} ${this.#options.note}${LINE_FEED}`)
  }

  async stop(): Promise<void> {}
}

export interface ProcessTypecheckOptions {
  bin: string
  root: string
  spawn: SpawnFn
  write: WriteLine
  clock: Clock
  color: boolean
}

// Output only: a type error is printed beside the server and never blocks a reload.
export class ProcessTypecheck implements TypecheckRunner {
  readonly #options: ProcessTypecheckOptions
  #child: ChildLike | undefined

  constructor(options: ProcessTypecheckOptions) {
    this.#options = options
  }

  start(): void {
    if (this.#child !== undefined) return
    const child = this.#options.spawn(this.#options.bin, [TYPECHECK_PRETTY_FLAG, String(this.#options.color), ...TYPECHECK_ARGS], {
      cwd: this.#options.root,
      stdio: ['ignore', 'pipe', 'pipe']
    })
    this.#child = child
    const flushOutput = [child.stdout, child.stderr].map((stream) => forwardLines(stream, (line) => this.#writeLine(line)))
    child.on('exit', () => {
      for (const flush of flushOutput) flush()
    })
    child.on('error', (error) => this.#writeLine(TypecheckMessage.spawnFailed(error.message)))
  }

  async stop(): Promise<void> {
    const child = this.#child
    if (child === undefined) return
    this.#child = undefined
    await terminate(child, { clock: this.#options.clock, signal: TYPECHECK_STOP_SIGNAL, timeoutMs: TYPECHECK_STOP_TIMEOUT_MS })
  }

  #writeLine(line: string): void {
    this.#options.write(`${stamp(this.#options.clock)} ${TYPECHECK_PREFIX} ${line}${LINE_FEED}`)
  }
}

export interface CreateTypecheckOptions extends Omit<ProcessTypecheckOptions, 'bin'> {
  exists: (path: string) => boolean
}

export function createTypecheck(options: CreateTypecheckOptions): TypecheckRunner {
  const { root, exists, spawn, write, clock, color } = options
  const bin = resolveTscBin(root, exists)
  if (bin === undefined) return new NullTypecheck({ write, clock, note: TSC_MISSING_NOTE })
  return new ProcessTypecheck({ bin, root, spawn, write, clock, color })
}
