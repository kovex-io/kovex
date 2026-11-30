import { IsSchema } from 'typebox'
import { Empty, RESPONSE_KEY, type EmptyBody, type ResponseBody, type RouteMeta } from './spec.ts'

const FIRST_SUCCESS_STATUS = 200
const LAST_SUCCESS_STATUS = 299

/** At least one status: a rule that has none is not ambiguous, it is unchecked. */
export type NonEmptyStatuses = readonly [number, ...number[]]

export const PlainReturn = { Unchecked: 'unchecked', Single: 'single', Ambiguous: 'ambiguous' } as const

/** What a handler's plain return means for a route: nothing to check, the one 2xx entry, or no way to tell which 2xx. */
export type PlainReturnRule =
  | { kind: typeof PlainReturn.Unchecked }
  | { kind: typeof PlainReturn.Single; status: number; body: ResponseBody }
  | { kind: typeof PlainReturn.Ambiguous; statuses: NonEmptyStatuses }

export interface ResponseContract {
  bodies: ReadonlyMap<number, ResponseBody>
  plain: PlainReturnRule
}

export const isEmptyBody = (value: unknown): value is EmptyBody => value === Empty

const isResponseBody = (value: unknown): value is ResponseBody => isEmptyBody(value) || IsSchema(value)
const isSuccess = (status: number): boolean => status >= FIRST_SUCCESS_STATUS && status <= LAST_SUCCESS_STATUS
const isNonEmpty = (statuses: readonly number[]): statuses is NonEmptyStatuses => statuses.length > 0
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function bodiesOf(response: Record<string, unknown>): Map<number, ResponseBody> {
  const bodies = new Map<number, ResponseBody>()
  for (const [status, body] of Object.entries(response)) {
    if (isResponseBody(body)) bodies.set(Number(status), body)
  }
  return bodies
}

function plainReturnOf(bodies: ReadonlyMap<number, ResponseBody>): PlainReturnRule {
  const statuses = [...bodies.keys()].filter(isSuccess)
  if (!isNonEmpty(statuses)) return { kind: PlainReturn.Unchecked }
  const [status] = statuses
  const body = bodies.get(status)
  if (statuses.length > 1 || body === undefined) return { kind: PlainReturn.Ambiguous, statuses }
  return { kind: PlainReturn.Single, status, body }
}

function contractOf(meta: RouteMeta): ResponseContract | undefined {
  const response = meta[RESPONSE_KEY]
  if (!isRecord(response)) return undefined
  const bodies = bodiesOf(response)
  return { bodies, plain: plainReturnOf(bodies) }
}

const NO_CONTRACT = null
const contracts = new WeakMap<RouteMeta, ResponseContract | typeof NO_CONTRACT>()

/** The contract a route's `response` map declares; undefined when it declares none. It is read once per route. */
export function responseContractOf(meta: RouteMeta | undefined): ResponseContract | undefined {
  if (meta === undefined) return undefined
  let contract = contracts.get(meta)
  if (contract === undefined) {
    contract = contractOf(meta) ?? NO_CONTRACT
    contracts.set(meta, contract)
  }
  return contract ?? undefined
}
