import { basename } from 'node:path'
import { ChangeAction } from './constants.ts'
import { isIgnoredPath } from './ignored-path.ts'

export interface Rule {
  test(path: string): boolean
  action: ChangeAction
}

export const RESTART_FILES: readonly string[] = ['package.json']
export interface DefaultRuleOptions {
  root: string
  entryPath: string
  isLoaded: (path: string) => boolean
}

const RESTART_GLOBS = ['tsconfig*.json', '.env*', 'kovex.config.*']
const HOT_EXTENSION = /\.(ts|mts|cts|js|mjs|cjs|json)$/
const ANY_PATH = () => true

function globToRegex(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`)
}

function isRestartFile(path: string): boolean {
  const fileName = basename(path)
  if (RESTART_FILES.includes(fileName)) return true
  return RESTART_GLOBS.some((glob) => globToRegex(glob).test(fileName))
}

function isHotExtension(path: string): boolean {
  return HOT_EXTENSION.test(path)
}

// The first matching rule decides; the list is data, so a new kind of change is one more entry.
export function classify(path: string, rules: readonly Rule[]): ChangeAction {
  const matched = rules.find((rule) => rule.test(path))
  return matched === undefined ? ChangeAction.Ignore : matched.action
}

// A file with a module extension is hot only when the app loaded it: an app that writes its own .json or .js
// output would otherwise reload itself for ever.
export function createDefaultRules(options: DefaultRuleOptions): readonly Rule[] {
  const { root, entryPath, isLoaded } = options
  return [
    { test: (path) => isIgnoredPath(path, root), action: ChangeAction.Ignore },
    { test: (path) => path === entryPath, action: ChangeAction.Restart },
    { test: isRestartFile, action: ChangeAction.Restart },
    { test: (path) => isHotExtension(path) && isLoaded(path), action: ChangeAction.Hot },
    { test: ANY_PATH, action: ChangeAction.Ignore }
  ]
}
