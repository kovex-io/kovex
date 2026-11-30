import type { TransportFactory } from '@kovex/core'
import { DevHost, type LoadAppFn } from './host.ts'
import type { Reporter } from './reporter.ts'
import { ChangeAction, ExitCode } from './constants.ts'
import type { TypecheckRunner } from './typecheck.ts'
import type { Watcher } from './watcher.ts'
import type { Clock } from './ports.ts'

const RESTART_PATH_SEPARATOR = ', '
const GENERATION_STEP = 1

export const ChildMessage = {
  fullRestart: (paths: readonly string[]) => `${paths.join(RESTART_PATH_SEPARATOR)} changed (full restart)`,
  reloadCap: (max: number) => `max hot reloads (${max}) reached`
} as const

// Restart beats hot, and hot beats ignore: one restart-class file in a batch restarts once, with no reload first.
export function reduceBatch(actions: readonly ChangeAction[]): ChangeAction {
  if (actions.includes(ChangeAction.Restart)) return ChangeAction.Restart
  if (actions.includes(ChangeAction.Hot)) return ChangeAction.Hot
  return ChangeAction.Ignore
}

// Shared with the module loader, which versions every project module by this number.
export class Generation {
  #current = 0

  current(): number {
    return this.#current
  }

  next(): number {
    this.#current += GENERATION_STEP
    return this.#current
  }
}

// ESM modules cannot be unloaded, so hot reloads are capped and the process restarts after the cap.
export class ReloadCounter {
  readonly #max: number
  #recorded = 0

  constructor(max: number) {
    this.#max = max
  }

  record(): void {
    this.#recorded += GENERATION_STEP
  }

  get exhausted(): boolean {
    return this.#recorded >= this.#max
  }
}

export interface DevChildOptions {
  entry: string
  port: number
  host: string
  reporter: Reporter
  transport: TransportFactory
  clock: Clock
  loadApp: LoadAppFn
  watcher: Watcher
  typecheck: TypecheckRunner
  classify: (path: string) => ChangeAction
  generation: Generation
  maxHotReloads: number
  exit: (code: ExitCode) => void
}

// One dev process: serves the app, reloads on hot changes, and exits for a restart.
export class DevChild {
  readonly #options: DevChildOptions
  readonly #host: DevHost
  readonly #reloads: ReloadCounter
  #queue: Promise<void> = Promise.resolve()
  #started = false

  constructor(options: DevChildOptions) {
    this.#options = options
    this.#host = new DevHost({
      entry: options.entry,
      transport: options.transport,
      reporter: options.reporter,
      clock: options.clock,
      loadApp: options.loadApp
    })
    this.#reloads = new ReloadCounter(options.maxHotReloads)
  }

  async start(): Promise<void> {
    const starting = this.#host.start(this.#options.port, this.#options.host)
    // Batches wait behind the start so a reload never overlaps it; a failed start leaves #started false and drops them.
    this.#queue = starting.then(
      () => {
        this.#started = true
      },
      () => undefined
    )
    this.#options.watcher.on((paths) => this.#enqueue(paths))
    await starting
    this.#options.typecheck.start()
  }

  async stop(): Promise<void> {
    this.#options.watcher.close()
    await this.#options.typecheck.stop()
    await this.#host.close()
  }

  // Batches run one at a time, so two reloads never overlap.
  #enqueue(paths: readonly string[]): void {
    this.#queue = this.#queue.then(() => this.#handleBatch(paths))
  }

  async #handleBatch(paths: readonly string[]): Promise<void> {
    if (!this.#started) return
    const action = reduceBatch(paths.map((path) => this.#options.classify(path)))
    if (action === ChangeAction.Ignore) return
    if (action === ChangeAction.Restart) return this.#restart(this.#restartReason(paths))
    if (this.#reloads.exhausted) return this.#restart(ChildMessage.reloadCap(this.#options.maxHotReloads))

    this.#reloads.record()
    this.#options.generation.next()
    await this.#host.reload()
  }

  #restartReason(paths: readonly string[]): string {
    const restartPaths = paths.filter((path) => this.#options.classify(path) === ChangeAction.Restart)
    return ChildMessage.fullRestart(restartPaths)
  }

  async #restart(reason: string): Promise<void> {
    this.#options.reporter.restarting(reason)
    await this.stop()
    this.#options.exit(ExitCode.Restart)
  }
}
