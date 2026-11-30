import { HttpStatus, Kovex } from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'
import { Health, type ReadinessCheck } from '@kovex/core/health'
import { RateLimit } from '@kovex/core/rate-limit'
import { SecurityHeaders } from '@kovex/core/security-headers'
import { Static } from '@kovex/core/static'
import { Validation } from '@kovex/core/validation'
import { TodoDefaults } from './config.ts'
import { TodoPaths } from './todo-contract.ts'
import { openDatabase } from './database.ts'
import { registerTodoRoutes } from './todo-routes.ts'
import { TodoStore } from './todo-store.ts'
import { WriteRateLimitStore } from './write-rate-limit.ts'

// Everything the page loads comes from this origin; React sets no inline script, and the stylesheet is a file.
const CONTENT_SECURITY_POLICY = "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
const DATABASE_CHECK = 'database'

export interface WriteLimit {
  readonly max: number
  readonly windowMs: number
}

export interface TodoAppOptions {
  readonly databaseUrl: string
  readonly publicDir: string
  readonly writeLimit?: WriteLimit
}

const defaultWriteLimit: WriteLimit = { max: TodoDefaults.writesPerWindow, windowMs: TodoDefaults.writeWindowMs }

function installPlugins(app: Kovex, options: TodoAppOptions, store: TodoStore): void {
  const database: ReadinessCheck = { name: DATABASE_CHECK, check: () => store.isReachable() }
  const writes = new WriteRateLimitStore()
  app.install(Health, { checks: [database] })
  app.install(SecurityHeaders, { contentSecurityPolicy: CONTENT_SECURITY_POLICY })
  app.install(RateLimit, { ...(options.writeLimit ?? defaultWriteLimit), store: writes, key: writes.key })
  app.install(ContentNegotiation)
  app.install(Validation, { status: HttpStatus.BadRequest, coerce: true })
  app.install(Static, { root: options.publicDir, spa: { exclude: [TodoPaths.api] } })
}

/** The todo app: a JSON API under /api, health checks, and the single page from `publicDir`. */
export function createTodoApp(options: TodoAppOptions): Kovex {
  const app = new Kovex()
  const prisma = openDatabase(options.databaseUrl)
  const store = new TodoStore(prisma)
  app.onShutdown(() => void prisma.$disconnect())
  installPlugins(app, options, store)
  registerTodoRoutes(app, store)
  return app
}
