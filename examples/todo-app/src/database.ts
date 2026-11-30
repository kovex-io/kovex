import { createRequire } from 'node:module'
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3'
import { PrismaClient } from '@prisma/client'

// `kovex build` bundles better-sqlite3, whose own lookup of its native addon only works from inside node_modules.
// The addon is resolved here instead, from this module in development and from the bundle's folder in production.
const NATIVE_ADDON = 'better-sqlite3/build/Release/better_sqlite3.node'

/** The one place the app opens its database. Nothing connects until the first query. */
export function openDatabase(databaseUrl: string): PrismaClient {
  const nativeBinding = createRequire(import.meta.url).resolve(NATIVE_ADDON)
  return new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: databaseUrl, nativeBinding }) })
}
