import { existsSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type { Kovex } from '@kovex/core'
import { installDevLoader } from './dev/loader.ts'
import { findProjectRoot, ProjectRootNotFound } from './dev/project-root.ts'

/** What a build reads from a loaded app. */
export interface LoadedApp extends Pick<Kovex, 'routes' | 'started' | 'close' | 'docsInfo' | 'securitySchemes' | 'errorContract'> {}

export const LoadAppMessage = {
  noDefaultExport: (entry: string) =>
    `${entry} has no default export. Export the app (export default app) and call app.listen() in a separate file, or guard it so it does not run during build.`,
  notKovex: (entry: string) => `${entry} is not a Kovex app: its default export must be the Kovex instance.`,
  alreadyListening: (entry: string) =>
    `${entry} started the server at import time. Call app.listen() in a separate file, or guard it so it does not run during build.`,
  importFailed: (entry: string) => `Could not import ${entry}`
} as const

// The methods that tell a Kovex app from any other default export; the build calls each of them.
const APP_METHODS = ['routes', 'handler', 'close', 'securitySchemes', 'errorContract'] as const
const STARTED_PROPERTY = 'started'

// Checked by shape, not by class: the project's own copy of @kovex/core may differ from the one the build loads.
export function isKovexLike(value: unknown): value is LoadedApp {
  if (typeof value !== 'object' || value === null) return false
  const hasMethods = APP_METHODS.every((name) => typeof Reflect.get(value, name) === 'function')
  return hasMethods && typeof Reflect.get(value, STARTED_PROPERTY) === 'boolean'
}

// A lone file with no package.json above it is its own project: only its directory is compiled.
function loaderRoot(entry: string): string {
  try {
    return findProjectRoot(entry, existsSync)
  } catch (error: unknown) {
    if (error instanceof ProjectRootNotFound) return path.dirname(entry)
    throw error
  }
}

// Node caches a module by URL for the life of the process. Each load gets its own generation, so loading an
// entry again evaluates it again instead of handing back the app an earlier load already used.
function loadCounter(): () => number {
  let loads = 0
  return () => ++loads
}

const nextLoad = loadCounter()

interface EntryModule {
  default?: unknown
}

// The loader kovex dev uses, installed only while the entry and what it imports are being loaded.
async function importEntry(entry: string): Promise<EntryModule> {
  const generation = nextLoad()
  const loader = installDevLoader({ root: loaderRoot(entry), generation: () => generation })
  try {
    return await import(pathToFileURL(entry).href)
  } finally {
    loader.deregister()
  }
}

async function importApp(entry: string): Promise<LoadedApp> {
  let loaded: EntryModule
  try {
    loaded = await importEntry(entry)
  } catch (error: unknown) {
    throw new Error(LoadAppMessage.importFailed(entry), { cause: error })
  }
  if (loaded.default === undefined) throw new Error(LoadAppMessage.noDefaultExport(entry))
  if (!isKovexLike(loaded.default)) throw new Error(LoadAppMessage.notKovex(entry))
  return loaded.default
}

/**
 * Imports `entry` with the dev loader and returns its default export, which must be a Kovex app that is not listening.
 * An app that started listening at import time is closed and refused.
 */
export async function loadApp(entry: string): Promise<LoadedApp> {
  const absolutePath = path.resolve(entry)
  const app = await importApp(absolutePath)
  if (app.started) {
    await app.close()
    throw new Error(LoadAppMessage.alreadyListening(absolutePath))
  }
  return app
}
