import { NullErrorReplyCheck, type ErrorReplyCheck } from '../../context/error-replies.ts'
import { errorStatusesOf, type ErrorContract, type ErrorSources } from '../../routing/error-contract.ts'
import { responseContractOf } from '../../routing/response-contract.ts'
import type { MatchedRoute, RouteMeta } from '../../routing/spec.ts'
import { errorEntriesOf } from '../../support/errors/error-entry.ts'
import { closedValidator, contractViolations, type Validator } from './contract-check.ts'
import { ResponseMode } from './contract-guard.ts'

/** A route that declares neither responses nor errors has made no promise about its statuses. */
const ANY_STATUS = 'any'
type AllowedStatuses = ReadonlySet<number> | typeof ANY_STATUS

/** Holds error replies to the statuses their route declares and to the application's one error schema. */
class EnforcedErrorReplies implements ErrorReplyCheck {
  readonly #sources: ErrorSources
  readonly #validator: Validator
  // A spec may be shared by several routes, and a plugin may declare a status by pattern or method: the answer is per route.
  readonly #allowed = new WeakMap<RouteMeta, Map<string, AllowedStatuses>>()

  constructor(contract: ErrorContract) {
    this.#sources = contract
    this.#validator = closedValidator(contract.body.schema)
  }

  allowsStatus(route: MatchedRoute | undefined, status: number): boolean {
    if (route === undefined) return true
    const allowed = this.#allowedOn(route)
    return allowed === ANY_STATUS || allowed.has(status)
  }

  bodyViolations(body: unknown): readonly string[] {
    return contractViolations(this.#validator, body)
  }

  #allowedOn(route: MatchedRoute): AllowedStatuses {
    const key = `${route.method} ${route.pattern}`
    const sharing = this.#routesSharing(route.meta)
    let allowed = sharing.get(key)
    if (allowed === undefined) {
      allowed = this.#declaredOn(route)
      sharing.set(key, allowed)
    }
    return allowed
  }

  #routesSharing(meta: RouteMeta): Map<string, AllowedStatuses> {
    let sharing = this.#allowed.get(meta)
    if (sharing === undefined) {
      sharing = new Map()
      this.#allowed.set(meta, sharing)
    }
    return sharing
  }

  #declaredOn(route: MatchedRoute): AllowedStatuses {
    const responses = responseContractOf(route.meta)
    if (responses === undefined && errorEntriesOf(route.meta).length === 0) return ANY_STATUS
    const errorStatuses = errorStatusesOf(route, this.#sources).map((entry) => entry.status)
    return new Set([...errorStatuses, ...(responses?.bodies.keys() ?? [])])
  }
}

/** Error replies are checked under 'enforce' only: 'strip' and 'off' reject nothing. */
export function createErrorReplyCheck(mode: ResponseMode, contract: ErrorContract): ErrorReplyCheck {
  return mode === ResponseMode.Enforce ? new EnforcedErrorReplies(contract) : NullErrorReplyCheck
}
