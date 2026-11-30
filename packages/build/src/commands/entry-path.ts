import { resolve } from 'node:path'
import { UsageError } from '../errors.ts'

export const EntryMessage = {
  notFound: (absolutePath: string) => `Entry not found: ${absolutePath}`
} as const

export interface EntryPathDeps {
  cwd: string
  exists: (path: string) => boolean
}

// The one place a command line entry becomes a path: everything after it receives an absolute path that exists.
export function resolveEntry(entry: string, deps: EntryPathDeps): string {
  const absolutePath = resolve(deps.cwd, entry)
  if (!deps.exists(absolutePath)) throw new UsageError(EntryMessage.notFound(absolutePath))
  return absolutePath
}
