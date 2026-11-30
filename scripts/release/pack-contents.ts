// What a published tarball may and must contain. Paths are relative to the package root.
import { isJsonObject, parseManifest, type JsonObject } from './example-versions.ts'

export interface PackRules {
  readonly required: readonly string[]
  /** A file that is run as a command, so it must start with the node shebang. */
  readonly shebangFile?: string
}

export type PublishedPackage = '@kovex/core' | '@kovex/build'

export const NODE_SHEBANG = '#!/usr/bin/env node'

const ALWAYS_REQUIRED = ['package.json', 'README.md', 'LICENSE'] as const
const CLI_FILE = 'dist/cli.js'

export const PACK_RULES: Readonly<Record<PublishedPackage, PackRules>> = {
  '@kovex/core': { required: ALWAYS_REQUIRED },
  '@kovex/build': { required: [...ALWAYS_REQUIRED, CLI_FILE], shebangFile: CLI_FILE }
}

const EXPORTS_FIELD = 'exports'
const ExportCondition = { Import: 'import', Types: 'types' } as const
const CURRENT_DIRECTORY_PREFIX = './'

/** One import path of a package: `.` for the package itself, `./server` for `@kovex/core/server`. */
export interface PackageEntry {
  readonly subpath: string
  readonly importFile: string
  readonly typesFile: string
}

function withoutDotSlash(file: string): string {
  return file.startsWith(CURRENT_DIRECTORY_PREFIX) ? file.slice(CURRENT_DIRECTORY_PREFIX.length) : file
}

function fileOf(entry: JsonObject, condition: string, subpath: string): string {
  const file = entry[condition]
  if (typeof file !== 'string') throw new TypeError(`exports["${subpath}"] of the manifest has no "${condition}" path`)
  return withoutDotSlash(file)
}

function exportEntries(manifestText: string): Array<readonly [string, JsonObject]> {
  const exported = parseManifest(manifestText)[EXPORTS_FIELD]
  if (!isJsonObject(exported)) throw new TypeError('the manifest has no exports object')
  return Object.entries(exported).map(([subpath, entry]) => {
    if (!isJsonObject(entry)) throw new TypeError(`exports["${subpath}"] of the manifest is not an object`)
    return [subpath, entry] as const
  })
}

/** The entries a manifest's `exports` declares, each with the compiled files it points at. */
export function packageEntries(manifestText: string): PackageEntry[] {
  return exportEntries(manifestText).map(([subpath, entry]) => ({
    subpath,
    importFile: fileOf(entry, ExportCondition.Import, subpath),
    typesFile: fileOf(entry, ExportCondition.Types, subpath)
  }))
}

/** The rules of a package plus the compiled files of every entry its manifest declares. */
export function withEntryFiles(rules: PackRules, manifestText: string): PackRules {
  const entryFiles = packageEntries(manifestText).flatMap((entry) => [entry.importFile, entry.typesFile])
  return { ...rules, required: [...rules.required, ...entryFiles] }
}

/** The one condition that points at the TypeScript files of the repository; a published package does not ship them. */
export const REPOSITORY_CONDITION = '@kovex/source'
const DECLARATION_SUFFIX = '.d.ts'
const INTERNAL_TAG = '@internal'

/** Each condition of each entry whose target is missing from the tarball. */
export function unshippedConditionProblems(manifestText: string, files: readonly string[]): string[] {
  const present = new Set(files)
  return exportEntries(manifestText).flatMap(([subpath, entry]) =>
    Object.entries(entry)
      .flatMap(([condition, target]) => (typeof target === 'string' ? [{ condition, file: withoutDotSlash(target) }] : []))
      .filter(({ file }) => !present.has(file))
      .map(({ condition, file }) => `exports["${subpath}"]["${condition}"] targets ${file}, which is not in the tarball`)
  )
}

/** One problem for each entry of a packed manifest that still has the repository condition. */
export function repositoryConditionProblems(manifestText: string): string[] {
  return exportEntries(manifestText)
    .filter(([, entry]) => REPOSITORY_CONDITION in entry)
    .map(([subpath]) => `exports["${subpath}"] still has the ${REPOSITORY_CONDITION} condition`)
}

const CORE_PACKAGE = '@kovex/core'

/** `@kovex/build` reads the unstable `./internal` of core, so it asks for the one core version it was packed with, installed once by the user. */
export function peerDependencyProblem(buildManifestText: string, coreVersion: string): string | undefined {
  const manifest = parseManifest(buildManifestText)
  const peers = manifest.peerDependencies
  const peered = isJsonObject(peers) ? peers[CORE_PACKAGE] : undefined
  if (peered !== coreVersion) return `peerDependencies["${CORE_PACKAGE}"] is ${String(peered)}, expected ${coreVersion}`
  const dependencies = manifest.dependencies
  return isJsonObject(dependencies) && CORE_PACKAGE in dependencies ? `dependencies["${CORE_PACKAGE}"] must not be set next to the peer dependency` : undefined
}

export function internalDeclarationProblem(file: string, content: string): string | undefined {
  return content.includes(INTERNAL_TAG) ? `${file} holds an ${INTERNAL_TAG} member` : undefined
}

/** One problem for each declaration file among `files` whose content holds an `@internal` member. */
export function internalDeclarationProblems(files: readonly string[], read: (file: string) => string): string[] {
  return files.filter((file) => file.endsWith(DECLARATION_SUFFIX)).flatMap((file) => internalDeclarationProblem(file, read(file)) ?? [])
}

const ALLOWED_AT_ROOT: ReadonlySet<string> = new Set(['package.json', 'README.md', 'LICENSE', 'CHANGELOG.md'])
const COMPILED_DIRECTORY = 'dist/'
const BUILD_INFO_SUFFIX = '.tsbuildinfo'

function isAllowed(file: string): boolean {
  if (file.endsWith(BUILD_INFO_SUFFIX)) return false
  return ALLOWED_AT_ROOT.has(file) || file.startsWith(COMPILED_DIRECTORY)
}

export function packProblems(files: readonly string[], rules: PackRules): string[] {
  const present = new Set(files)
  const unexpected = files.filter((file) => !isAllowed(file)).map((file) => `unexpected file: ${file}`)
  const missing = rules.required.filter((file) => !present.has(file)).map((file) => `missing file: ${file}`)
  return [...unexpected, ...missing]
}

export function shebangProblem(file: string, content: string): string | undefined {
  const firstLine = content.split('\n', 1)[0]
  return firstLine === NODE_SHEBANG ? undefined : `${file} does not start with "${NODE_SHEBANG}"`
}
