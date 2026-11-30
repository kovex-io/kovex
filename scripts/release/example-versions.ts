// The examples pin the published packages by exact version; a release moves the pins with the packages.

export type Json = string | number | boolean | null | Json[] | JsonObject
export interface JsonObject { [key: string]: Json }

const KOVEX_SCOPE = '@kovex/'
const DEPENDENCY_FIELDS = ['dependencies', 'devDependencies'] as const

export function isJsonObject(value: Json | undefined): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseManifest(text: string): JsonObject {
  const parsed: Json = JSON.parse(text)
  if (!isJsonObject(parsed)) throw new TypeError('package.json must be a JSON object')
  return parsed
}

export function manifestVersion(manifest: JsonObject): string {
  if (typeof manifest.version !== 'string') throw new TypeError(`package.json of ${String(manifest.name)} has no version`)
  return manifest.version
}

function kovexPins(manifest: JsonObject): [name: string, pinned: Json][] {
  return DEPENDENCY_FIELDS.flatMap((field) => {
    const dependencies = manifest[field]
    return isJsonObject(dependencies) ? Object.entries(dependencies).filter(([name]) => name.startsWith(KOVEX_SCOPE)) : []
  })
}

export function staleKovexPins(manifest: JsonObject, version: string): string[] {
  return kovexPins(manifest)
    .filter(([, pinned]) => pinned !== version)
    .map(([name, pinned]) => `${name} is pinned to ${String(pinned)}, expected ${version}`)
}

function repinned(dependencies: JsonObject, version: string): JsonObject {
  return Object.fromEntries(Object.entries(dependencies).map(([name, pinned]) => [name, name.startsWith(KOVEX_SCOPE) ? version : pinned]))
}

export function withKovexVersion(manifest: JsonObject, version: string): JsonObject {
  const result: JsonObject = { ...manifest }
  for (const field of DEPENDENCY_FIELDS) {
    const dependencies = manifest[field]
    if (isJsonObject(dependencies)) result[field] = repinned(dependencies, version)
  }
  return result
}

const PACKED_TARBALL = /(kovex-(?:core|build)-)[\w.+-]+?(\.tgz)/g

/** The text of a manifest that names the packed tarballs (`kovex-core-0.1.0.tgz`), with each name at `version`. */
export function withTarballVersion(manifestText: string, version: string): string {
  return manifestText.replace(PACKED_TARBALL, (_match, before: string, after: string) => `${before}${version}${after}`)
}

const VERSION_CONSTANT = /(export const KOVEX_VERSION = ')[^']*(')/
const NO_VERSION_CONSTANT = 'no KOVEX_VERSION constant to rewrite'

/** The source of the file that holds `KOVEX_VERSION`, with the constant set to `version`. */
export function withVersionConstant(source: string, version: string): string {
  if (!VERSION_CONSTANT.test(source)) throw new Error(NO_VERSION_CONSTANT)
  return source.replace(VERSION_CONSTANT, (_match, before: string, after: string) => `${before}${version}${after}`)
}
