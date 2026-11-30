import { isAbsolute, relative, sep } from 'node:path'
import { IGNORED_DIRS } from './constants.ts'

// Judged from the project root, so a project that lives under a directory named like an ignored one still reloads.
export function isIgnoredPath(absolutePath: string, root: string): boolean {
  const relativePath = relative(root, absolutePath)
  if (isAbsolute(relativePath)) return true
  return relativePath.split(sep).some((part) => IGNORED_DIRS.includes(part))
}
