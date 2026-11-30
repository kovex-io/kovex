import { Compile } from 'typebox/compile'
import type { TSchema } from 'typebox'
import { NullErrorReplyCheck, type ErrorReplyCheck } from '../../context/error-replies.ts'
import { jsonReplyConverters, Reply, toReply, type ReplyConverter } from '../../context/reply.ts'
import { replyWithStatus, type ResponseGuard } from '../../context/response-guard.ts'
import { isEmptyBody, PlainReturn, responseContractOf, type PlainReturnRule, type ResponseContract } from '../../routing/response-contract.ts'
import type { EmptyBody, MatchedRoute, ResponseBody } from '../../routing/spec.ts'
import { cloneOwned } from '../../support/schema/clone-data.ts'
import { contractViolation } from '../../support/errors/contract-violation.ts'
import { LogEvent } from '../../support/logging/log-event.ts'
import type { Logger } from '../../support/logging/logger.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { closedValidator, contractViolations, type Validator } from './contract-check.ts'

/** What an app does with a reply that differs from its route's declared `response` (`KovexOptions.responses`). */
export const ResponseMode = {
  Enforce: 'enforce',
  Strip: 'strip',
  Off: 'off'
} as const

export type ResponseMode = (typeof ResponseMode)[keyof typeof ResponseMode]

const NO_PATHS: readonly string[] = []
const MODES: readonly string[] = Object.values(ResponseMode)
const MODE_SEPARATOR = ', '
const unknownMode = (mode: string): string => `Kovex: responses "${mode}" is not one of ${MODES.join(MODE_SEPARATOR)}`

// A JavaScript caller can pass a mode the type forbids.
export function assertResponseMode(mode: ResponseMode | undefined): void {
  if (mode !== undefined && !MODES.includes(mode)) throw new TypeError(unknownMode(String(mode)))
}

/** Where a reply stands: the route it answers and the status it is sent with. */
interface Site {
  route: MatchedRoute
  status: number
}

declare const CONTRACT_BODY: unique symbol

/** A body the mode's policy has handled against the route's schema. Only a policy makes one. */
interface ContractBody {
  readonly [CONTRACT_BODY]: true
}

// The schema is known only at run time, so no static type describes the value; the mark records who let it through.
const passedByPolicy = (value: unknown): ContractBody => value as ContractBody

const isObject = (value: unknown): boolean => typeof value === 'object' && value !== null

// Where the contract declares a schema, only a body the policy handled is sent. A handler's object that the policy turned into
// a primitive (what its toJSON returned) is sent as JSON, which is how off mode sends it, whatever the primitive's type.
const sent = (status: number, body: ContractBody, returned: unknown, converters: readonly ReplyConverter[]): Reply =>
  replyWithStatus(status, body, isObject(returned) && !isObject(body) ? jsonReplyConverters : converters)

/** What a mode does with a reply on a route that has a contract. */
interface ModePolicy {
  /** The value to send where the contract declares a schema. */
  body(schema: TSchema, value: unknown, site: Site): ContractBody
  /** Called for a reply the contract has no place for: an undeclared status, a body where none is declared, or none where one is. */
  refuse(site: Site): void
}

class Validators {
  readonly #compile: (schema: TSchema) => Validator
  readonly #compiled = new WeakMap<TSchema, Validator>()

  constructor(compile: (schema: TSchema) => Validator) {
    this.#compile = compile
  }

  for(schema: TSchema): Validator {
    let validator = this.#compiled.get(schema)
    if (validator === undefined) {
      validator = this.#compile(schema)
      this.#compiled.set(schema, validator)
    }
    return validator
  }
}

/** A reply that differs from the contract in any way, an extra property included, is answered 500. */
class EnforcePolicy implements ModePolicy {
  readonly #log: Logger
  readonly #validators = new Validators(closedValidator)

  constructor(log: Logger) {
    this.#log = log
  }

  body(schema: TSchema, value: unknown, site: Site): ContractBody {
    const paths = contractViolations(this.#validators.for(schema), value)
    if (paths.length > 0) this.#reject(site, paths)
    return passedByPolicy(value)
  }

  refuse(site: Site): void {
    this.#reject(site, NO_PATHS)
  }

  // Only the failing paths are logged: the value may hold data that must not reach a log.
  #reject(site: Site, paths: readonly string[]): never {
    this.#log.error(LogEvent.ResponseInvalid, { route: `${site.route.method} ${site.route.pattern}`, status: site.status, paths })
    throw contractViolation()
  }
}

/** Undeclared properties are removed from a copy of the value; nothing is rejected. */
class StripPolicy implements ModePolicy {
  readonly #validators = new Validators(Compile)

  body(schema: TSchema, value: unknown): ContractBody {
    return passedByPolicy(this.#validators.for(schema).Clean(cloneOwned(value)))
  }

  refuse(): void {}
}

const offPolicy: ModePolicy = {
  body: (_schema, value) => passedByPolicy(value),
  refuse: () => {}
}

const isNothing = (value: unknown): boolean => value === undefined || value === null

/** Sends a reply with the status its route declares, and hands its body to the policy of the app's mode. */
export class ContractResponseGuard implements ResponseGuard {
  readonly #policy: ModePolicy
  readonly #errors: ErrorReplyCheck

  constructor(policy: ModePolicy, errors: ErrorReplyCheck) {
    this.#policy = policy
    this.#errors = errors
  }

  returned(route: MatchedRoute | undefined, value: unknown, converters: readonly ReplyConverter[]): Reply {
    const contract = responseContractOf(route?.meta)
    if (route === undefined || contract === undefined) return toReply(value, converters)
    if (value instanceof Reply) return this.#returnedReply(route, contract, value)
    return this.#plain(route, contract.plain, value, converters)
  }

  replied(route: MatchedRoute | undefined, status: number, body: unknown, converters: readonly ReplyConverter[]): Reply {
    const contract = responseContractOf(route?.meta)
    if (route === undefined || contract === undefined || body instanceof Reply) return replyWithStatus(status, body, converters)
    const site = { route, status }
    const declared = contract.bodies.get(status)
    if (declared === undefined || isEmptyBody(declared)) return this.#bodiless(site, declared, body, converters)
    return sent(status, this.#policy.body(declared, body, site), body, converters)
  }

  // A Reply's body was checked where it was built (ctx.reply, ctx.fail), or is a stream or bytes that no schema describes:
  // only its status is held to the contract. An error status may also come from the error entries and the installed plugins.
  #returnedReply(route: MatchedRoute, contract: ResponseContract, reply: Reply): Reply {
    const { status } = reply
    const declared = contract.bodies.has(status) || (status >= HttpStatus.BadRequest && this.#errors.allowsStatus(route, status))
    if (!declared) this.#policy.refuse({ route, status })
    return reply
  }

  #plain(route: MatchedRoute, rule: PlainReturnRule, value: unknown, converters: readonly ReplyConverter[]): Reply {
    if (rule.kind === PlainReturn.Unchecked) return toReply(value, converters)
    if (rule.kind === PlainReturn.Single) return this.#single({ route, status: rule.status }, rule.body, value, converters)
    return this.#outside({ route, status: rule.statuses[0] }, value, converters)
  }

  #single(site: Site, declared: ResponseBody, value: unknown, converters: readonly ReplyConverter[]): Reply {
    if (isEmptyBody(declared)) return isNothing(value) ? new Reply(site.status, {}, null) : this.#outside(site, value, converters)
    // null is a value a schema may allow; returning nothing is not.
    if (value === undefined) return this.#outside(site, value, converters)
    return sent(site.status, this.#policy.body(declared, value, site), value, converters)
  }

  // What the contract has no place for is refused under enforce, and otherwise sent as a route without a contract sends it.
  #outside(site: Site, value: unknown, converters: readonly ReplyConverter[]): Reply {
    this.#policy.refuse(site)
    return toReply(value, converters)
  }

  // A status the route does not declare, and a body where the status is declared Empty, have no place in the contract.
  #bodiless(site: Site, declared: EmptyBody | undefined, body: unknown, converters: readonly ReplyConverter[]): Reply {
    if (declared === undefined || !isNothing(body)) this.#policy.refuse(site)
    return replyWithStatus(site.status, body, converters)
  }
}

const POLICIES: Record<ResponseMode, (log: Logger) => ModePolicy> = {
  [ResponseMode.Enforce]: (log) => new EnforcePolicy(log),
  [ResponseMode.Strip]: () => new StripPolicy(),
  [ResponseMode.Off]: () => offPolicy
}

/** `errors` says which error statuses a route may send; without it a returned Reply at 400 or above is not held to the contract. */
export function createResponseGuard(mode: ResponseMode, log: Logger, errors: ErrorReplyCheck = NullErrorReplyCheck): ResponseGuard {
  return new ContractResponseGuard(POLICIES[mode](log), errors)
}
