import { routeKey } from '@kovex/core/internal'
import type { RouteListing } from '@kovex/core'
import { RequestPart } from '@kovex/core/validation'

/** A request part a route can declare a schema for. */
export type SchemaPart = RequestPart

/** One route of a manifest: its key, method, pattern, operationId and declared schemas. */
export type ManifestRoute = {
  key: string
  method: string
  pattern: string
  operationId?: string
  schemas: { part: SchemaPart; schema: unknown }[]
}

/** The routes and schemas of an app, as a build reads them. */
export type Manifest = {
  version: 1
  routes: ManifestRoute[]
}

const SCHEMA_PARTS: readonly SchemaPart[] = Object.values(RequestPart)

function schemasOf(route: RouteListing): ManifestRoute['schemas'] {
  const schemas: ManifestRoute['schemas'] = []
  for (const part of SCHEMA_PARTS) {
    const schema = route.meta[part]
    if (schema !== undefined) schemas.push({ part, schema })
  }
  return schemas
}

function manifestRoute(route: RouteListing): ManifestRoute {
  const key = routeKey(route.method, route.pattern)
  const entry: ManifestRoute = { key, method: route.method, pattern: route.pattern, schemas: schemasOf(route) }
  if (typeof route.meta.operationId === 'string') entry.operationId = route.meta.operationId
  return entry
}

/** The manifest of an app's registered routes. */
export function collectManifest(app: Pick<{ routes: () => RouteListing[] }, 'routes'>): Manifest {
  return { version: 1, routes: app.routes().map(manifestRoute) }
}
