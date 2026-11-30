import { readdirSync } from 'node:fs'
import { join } from 'node:path'

// TypeScript and plain JavaScript modules: a guard that reads only .ts never sees a .mjs script.
export const SOURCE_EXTENSIONS: readonly string[] = ['.ts', '.mts', '.mjs', '.js']
const PATH_SEPARATOR = /[\\/]/g
// Installed packages are not repository source, and a workspace such as benchmarks/ holds its own node_modules.
const INSTALLED_PACKAGES = /\/node_modules\//

export interface SourceFileOptions {
  readonly exclude?: readonly RegExp[]
  readonly extensions?: readonly string[]
}

// Absolute source paths under root, sorted, with forward slashes so the output is the same on every platform.
export function sourceFiles(root: string, options: SourceFileOptions = {}): string[] {
  const exclude = [INSTALLED_PACKAGES, ...(options.exclude ?? [])]
  const extensions = options.extensions ?? SOURCE_EXTENSIONS
  const files = readdirSync(root, { recursive: true })
    .map(String)
    .filter((relativePath) => extensions.some((extension) => relativePath.endsWith(extension)))
    .map((relativePath) => join(root, relativePath).replace(PATH_SEPARATOR, '/'))
    .filter((path) => !exclude.some((pattern) => pattern.test(path)))
  return files.sort()
}
