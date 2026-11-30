import { dirname, join } from 'node:path'
import { TSC_RELATIVE_PATH } from './constants.ts'

// Walks up from the project root, as Node itself resolves node_modules.
export function resolveTscBin(root: string, exists: (path: string) => boolean): string | undefined {
  let directory = root
  for (;;) {
    const candidate = join(directory, ...TSC_RELATIVE_PATH)
    if (exists(candidate)) return candidate
    const parent = dirname(directory)
    if (parent === directory) return undefined
    directory = parent
  }
}
