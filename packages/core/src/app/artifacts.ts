import { createHash } from 'node:crypto'
import type { RouteListing } from '../routing/route-table.ts'
import { routeKey } from '../routing/route-key.ts'
import { REQUEST_PARTS } from '../routing/spec.ts'
import type { OpenApiDocument } from '../openapi/document.ts'

/**
 * A compiled fast path for one request part. The contract, checked by test/validation-fast-path.test.ts
 * and by the build package's corpus parity test:
 * - return `undefined` to fall back to the generic checker;
 * - otherwise return exactly the value the generic checker returns for this input: same keys in the same
 *   order, same prototypes, same coercions, under every `unknownKeys` setting. An input for which the
 *   settings would differ (for example one with an unknown key in a closed object) must fall back.
 * - never throw, and never mutate the input.
 */
export type PrepareFn = (input: unknown) => unknown

/** What `kovex build` compiles for an app: schema fingerprints, fast paths by artifact key, and the OpenAPI document. */
export interface CompiledArtifacts {
  fingerprints: Readonly<Record<string, string>>
  prepare: Readonly<Record<string, PrepareFn>>
  openapi?: OpenApiDocument
}

export interface ArtifactOptions {
  /** Refuse to start when the app's routes and schemas differ from the ones built. Default false: a difference is ignored. */
  strict?: boolean
}

const KEY_PART_SEPARATOR = '#'

export const FINGERPRINT_ALGORITHM = 'sha256'
export const FINGERPRINT_ENCODING = 'hex'

export function artifactKey(routeKey: string, part: string): string {
  return `${routeKey}${KEY_PART_SEPARATOR}${part}`
}

const CIRCULAR_REFERENCE = '[Circular]'

/** A copy with object keys in sorted order at every depth; `ancestors` is the chain being walked, to stop at a cycle. */
function withSortedKeys(value: unknown, ancestors: unknown[]): unknown {
  if (value === null || typeof value !== 'object') return value
  if (ancestors.includes(value)) return CIRCULAR_REFERENCE
  ancestors.push(value)
  const copy = Array.isArray(value) ? value.map((item: unknown) => withSortedKeys(item, ancestors)) : sortedRecord(Object.entries(value), ancestors)
  ancestors.pop()
  return copy
}

const byKey = ([a]: [string, unknown], [b]: [string, unknown]): number => (a < b ? -1 : a > b ? 1 : 0)

function sortedRecord(entries: [string, unknown][], ancestors: unknown[]): Record<string, unknown> {
  const sorted: Record<string, unknown> = {}
  for (const [key, item] of entries.sort(byKey)) sorted[key] = withSortedKeys(item, ancestors)
  return sorted
}

function keySortedStringify(value: unknown): string {
  return JSON.stringify(withSortedKeys(value, []))
}

export function schemaFingerprint(schema: unknown): string {
  const json = keySortedStringify(schema)
  return createHash(FINGERPRINT_ALGORITHM).update(json).digest(FINGERPRINT_ENCODING)
}

/** The compiled artifacts an app was given, read by the plugins that use them. */
export interface ArtifactLookup {
  prepare(key: string): PrepareFn | undefined
  openapi(): OpenApiDocument | undefined
}

export class ArtifactStore implements ArtifactLookup {
  #fingerprints: Readonly<Record<string, string>> = {}
  #prepare: Readonly<Record<string, PrepareFn>> = {}
  #strict = false
  #openapi: OpenApiDocument | undefined

  use(artifacts: CompiledArtifacts, options: ArtifactOptions = {}): void {
    this.#fingerprints = artifacts.fingerprints
    this.#prepare = artifacts.prepare
    this.#strict = options.strict ?? false
    this.#openapi = artifacts.openapi
  }

  get strict(): boolean {
    return this.#strict
  }

  openapi(): OpenApiDocument | undefined {
    return this.#openapi
  }

  prepare(key: string): PrepareFn | undefined {
    return this.#prepare[key]
  }

  /** Drops every fast path not in `keys`, so a schema changed since the build is checked by the generic path. */
  keepFastPaths(keys: ReadonlySet<string>): void {
    this.#prepare = Object.fromEntries(Object.entries(this.#prepare).filter(([key]) => keys.has(key)))
  }

  fingerprints(): Readonly<Record<string, string>> {
    return this.#fingerprints
  }
}

const ArtifactMessage = {
  undeclaredAtBuild: (key: string): string => `${key} is declared at runtime but was not in the build`,
  changedSinceBuild: (key: string): string => `${key} has a different schema than at build time`,
  missingAtRuntime: (key: string): string => `${key} was in the build but is no longer declared`
} as const

/** How the app's declared schemas compare with the build: the differences, and the keys whose schema is the one built. */
export interface ArtifactComparison {
  readonly mismatches: readonly string[]
  readonly unchanged: ReadonlySet<string>
}

function declaredSchemas(routes: readonly RouteListing[]): Map<string, unknown> {
  const schemas = new Map<string, unknown>()
  for (const route of routes) {
    for (const part of REQUEST_PARTS) {
      const schema = route.meta[part]
      if (schema !== undefined) schemas.set(artifactKey(routeKey(route.method, route.pattern), part), schema)
    }
  }
  return schemas
}

function unchangedKeys(declared: ReadonlyMap<string, unknown>, built: Readonly<Record<string, string>>): Set<string> {
  const unchanged = new Set<string>()
  for (const [key, schema] of declared) {
    if (built[key] !== undefined && built[key] === schemaFingerprint(schema)) unchanged.add(key)
  }
  return unchanged
}

export function compareArtifacts(routes: readonly RouteListing[], store: ArtifactStore): ArtifactComparison {
  const declared = declaredSchemas(routes)
  const built = store.fingerprints()
  const unchanged = unchangedKeys(declared, built)
  const declaredKeys = [...declared.keys()]
  const mismatches = [
    ...declaredKeys.filter((key) => built[key] === undefined).map(ArtifactMessage.undeclaredAtBuild),
    ...declaredKeys.filter((key) => built[key] !== undefined && !unchanged.has(key)).map(ArtifactMessage.changedSinceBuild),
    ...Object.keys(built).filter((key) => !declared.has(key)).map(ArtifactMessage.missingAtRuntime)
  ]
  return { mismatches, unchanged }
}