import { spawn } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { DevChild, Generation } from './dev-child.ts'
import { installDevLoader } from './loader.ts'
import { createReporter, type Reporter } from './reporter.ts'
import { createTypecheck, NullTypecheck, type TypecheckRunner } from './typecheck.ts'
import { createWatcher, type Watcher } from './watcher.ts'
import { classify, createDefaultRules } from './classify.ts'
import { findProjectRoot } from './project-root.ts'
import { importKovexApp } from './host.ts'
import { nodeWatch, systemClock } from './system.ts'
import { type ChangeAction, DEBOUNCE_MS, DEV_HOST, ExitCode } from './constants.ts'
import { NodeHttpTransport, type TransportFactory } from '@kovex/core'

const TYPECHECK_DISABLED_NOTE = 'type checking disabled by --no-typecheck'

export interface ChildConfig {
  entry: string
  port: number
  typecheck: boolean
  maxHotReloads: number
  write: (line: string) => void
  // For Kovex's own lines and for tsc's, which writes to a pipe here and cannot see the terminal.
  color: boolean
  exit: (code: ExitCode) => void
}

function typecheckFor(config: ChildConfig, root: string): TypecheckRunner {
  if (!config.typecheck) {
    return new NullTypecheck({ write: config.write, clock: systemClock, note: TYPECHECK_DISABLED_NOTE })
  }
  return createTypecheck({ root, exists: existsSync, spawn, write: config.write, clock: systemClock, color: config.color })
}

// An entry that does not exist is reported when it is imported, so it is left as it was given here.
function realPathOf(path: string): string {
  return existsSync(path) ? realpathSync(path) : path
}

export const devTransport: TransportFactory = (handler, bodyLimitFor) => new NodeHttpTransport(handler, { bodyLimitFor })

// One real path for the loader, the watcher and the rules: a project reached through a symlink would otherwise
// be watched under one name and loaded under another.
function projectRootOf(entry: string): string {
  return realPathOf(findProjectRoot(entry, existsSync))
}

function reporterFor(config: ChildConfig): Reporter {
  return createReporter({ write: config.write, now: systemClock.now, color: config.color })
}

function watcherFor(root: string, reporter: Reporter): Watcher {
  return createWatcher({ root, debounceMs: DEBOUNCE_MS, watch: nodeWatch, clock: systemClock, onError: (error) => reporter.failed(error) })
}

function classifierFor(root: string, entry: string, hasLoaded: (path: string) => boolean): (path: string) => ChangeAction {
  const rules = createDefaultRules({ root, entryPath: realPathOf(entry), isLoaded: hasLoaded })
  return (path) => classify(path, rules)
}

// The one place the dev child's parts are wired together; every part is injected, so this file only assembles.
export function composeDevChild(config: ChildConfig): DevChild {
  const root = projectRootOf(config.entry)
  const generation = new Generation()
  const loader = installDevLoader({ root, generation: () => generation.current() })
  const reporter = reporterFor(config)
  return new DevChild({
    entry: config.entry,
    port: config.port,
    host: DEV_HOST,
    reporter,
    transport: devTransport,
    clock: systemClock, loadApp: importKovexApp,
    watcher: watcherFor(root, reporter),
    typecheck: typecheckFor(config, root),
    classify: classifierFor(root, config.entry, (path) => loader.hasLoaded(path)),
    generation,
    maxHotReloads: config.maxHotReloads,
    exit: config.exit
  })
}
