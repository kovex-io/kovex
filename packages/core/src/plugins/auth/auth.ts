import { createHash, timingSafeEqual } from 'node:crypto'
import { Capability } from '../../app/capabilities.ts'
import type { Plugin } from '../../app/plugin.ts'
import type { KovexBuilder } from '../../app/builder.ts'
import type { Ctx } from '../../context/ctx.ts'
import { Reply } from '../../context/reply.ts'
import { HttpError } from '../../support/errors/errors.ts'
import { ErrorCode } from '../../support/errors/error-code.ts'
import { LogEvent } from '../../support/logging/log-event.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { BEARER_SCHEME } from './bearer.ts'
import { Phase } from '../../app/request/pipeline.ts'
import { ApiKeyLocation, type OpenApiSecurityScheme } from '../../openapi/document.ts'

/** Who made the request, as established by an `AuthStrategy`. */
export interface Principal {
  subject: string
  claims: Readonly<Record<string, unknown>>
}

/** One way to establish who made a request; `Auth` tries its strategies in order. */
export interface AuthStrategy {
  /** Names the strategy in logs and in the OpenAPI document's security schemes. */
  readonly name: string
  /** Resolves to the caller, or undefined when this strategy finds no valid credential. */
  authenticate(ctx: Ctx): Promise<Principal | undefined>
  /**
   * How the credential is presented, for the OpenAPI document. A strategy without one is left out of it.
   * A function receives the app the strategy is installed into and may throw to refuse the install.
   */
  readonly scheme?: OpenApiSecurityScheme | ((app: KovexBuilder) => OpenApiSecurityScheme)
}

export interface AuthConfig {
  /** Tried in order; the first principal found admits the request. */
  strategies: readonly AuthStrategy[]
}

const PLUGIN_NAME = 'auth'
const PRINCIPAL_STATE_KEY = 'principal'
const DIGEST_ALGORITHM = 'sha256'
const UNAUTHORIZED_MESSAGE = 'Authentication required'
const API_KEY_STRATEGY_NAME = 'api-key'
const API_KEY_SCHEME: OpenApiSecurityScheme = { type: 'apiKey', in: ApiKeyLocation.Header, name: HttpHeader.XApiKey }

const digestOf = (value: string): Buffer => createHash(DIGEST_ALGORITHM).update(value).digest()

interface KeyEntry {
  digest: Buffer
  principal: Principal
}

/** Matches the `x-api-key` header against configured keys. Digests make every comparison the same length. */
export function createApiKeyStrategy(keys: ReadonlyMap<string, Principal>): AuthStrategy {
  const entries: KeyEntry[] = [...keys].map(([key, principal]) => ({ digest: digestOf(key), principal: freezePrincipal(principal) }))
  return {
    name: API_KEY_STRATEGY_NAME,
    scheme: API_KEY_SCHEME,
    authenticate(ctx) {
      const presented = ctx.headers[HttpHeader.XApiKey]
      return Promise.resolve(presented === undefined ? undefined : matchKey(entries, digestOf(presented)))
    }
  }
}

/**
 * A deep copy of the principal whose objects and arrays no handler can change, and that shares no object with the session or the key table it came from.
 * The API-key strategy makes a fresh copy for each request, so a handler never holds what a later request reads.
 * A `Date`, a `Map`, a Buffer or another typed array inside it cannot be frozen and stays mutable by the handler, but the change is never saved.
 */
export function freezePrincipal(principal: Principal): Principal {
  return deepFreeze({ subject: principal.subject, claims: structuredClone(principal.claims) })
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || ArrayBuffer.isView(value)) return value
  Object.freeze(value)
  for (const member of Object.values(value)) {
    if (!Object.isFrozen(member)) deepFreeze(member)
  }
  return value
}

function matchKey(entries: readonly KeyEntry[], presented: Buffer): Principal | undefined {
  let match: Principal | undefined
  for (const entry of entries) {
    if (timingSafeEqual(entry.digest, presented)) match = entry.principal
  }
  return match === undefined ? undefined : freezePrincipal(match)
}

/** Records which strategy failed and the error's class. The message may quote a credential, so it is never logged. */
function logFailure(ctx: Ctx, strategy: AuthStrategy, error: unknown): void {
  const errorClass = error instanceof Error ? error.constructor.name : typeof error
  ctx.log.warn(LogEvent.AuthStrategyFailed, { strategy: strategy.name, error: errorClass })
}

// A failing strategy must not turn a bad credential into a 500 or leak why.
async function attempt(strategy: AuthStrategy, ctx: Ctx): Promise<Principal | undefined> {
  try {
    return await strategy.authenticate(ctx)
  } catch (error) {
    logFailure(ctx, strategy, error)
    return undefined
  }
}

async function authenticate(strategies: readonly AuthStrategy[], ctx: Ctx): Promise<Principal | undefined> {
  for (const strategy of strategies) {
    const principal = await attempt(strategy, ctx)
    if (principal !== undefined) return principal
  }
  return undefined
}

function unauthorizedReply(ctx: Ctx): Reply {
  const headers = { [HttpHeader.WwwAuthenticate]: BEARER_SCHEME }
  return ctx.fail(new HttpError(HttpStatus.Unauthorized, UNAUTHORIZED_MESSAGE, { code: ErrorCode.Unauthorized, headers }))
}

/**
 * Requires a principal on routes declared with `auth: true`: answers 401 when no strategy finds one, and otherwise
 * stores it for the handler. A strategy that throws counts as finding none.
 */
export const Auth: Plugin<AuthConfig> = {
  name: PLUGIN_NAME,
  install(app, config) {
    for (const strategy of config.strategies) {
      const scheme = typeof strategy.scheme === 'function' ? strategy.scheme(app) : strategy.scheme
      if (scheme !== undefined) app.registerSecurityScheme(strategy.name, scheme)
    }
    app.provide(Capability.Auth)
    app.declareError({ status: HttpStatus.Unauthorized, appliesTo: (route) => route.meta.auth === true })
    app.intercept(Phase.Security, async (ctx, next) => {
      if (ctx.route?.meta.auth !== true) return next()
      const principal = await authenticate(config.strategies, ctx)
      if (principal === undefined) return unauthorizedReply(ctx)
      ctx.state[PRINCIPAL_STATE_KEY] = principal
      return next()
    })
  }
}
