import { existsSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

export const PACKAGE_DIRECTORY = path.resolve(import.meta.dirname, '../..')
export const DIST_DIRECTORY = path.join(PACKAGE_DIRECTORY, 'dist')
const SOURCE_DIRECTORY = path.join(PACKAGE_DIRECTORY, 'src')
/** The entry that is not a supported API: what only it exports is not something an app can name. */
export const INTERNAL_ENTRY = './internal'
const SOURCE_SUFFIX = '.ts'
const DECLARATION_SUFFIX = '.d.ts'

export const BuiltDeclarationsMessage = {
  Stale: 'dist is older than src for these files: run pnpm build before the tests that read the published declarations'
} as const

const modifiedAt = (file: string): number => statSync(file).mtimeMs

/** Each source file whose declaration file in `dist` is missing or older than it, so a guard never reads a stale build. */
export function staleDeclarations(): string[] {
  return readdirSync(SOURCE_DIRECTORY, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith(SOURCE_SUFFIX))
    .filter((file) => {
      const declaration = path.join(DIST_DIRECTORY, file.slice(0, -SOURCE_SUFFIX.length) + DECLARATION_SUFFIX)
      return !existsSync(declaration) || modifiedAt(declaration) < modifiedAt(path.join(SOURCE_DIRECTORY, file))
    })
    .sort()
}
