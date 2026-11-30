import type { BodyLimitFor } from '../../http/transport.ts'
import { pathOf } from '../../routing/path.ts'
import type { RouteTable } from '../../routing/route-table.ts'
import { RouteOutcome } from '../../routing/route-outcome.ts'
import { BODY_LIMIT_KEY } from '../../routing/spec.ts'
import type { RouteEntry } from './request-handler.ts'

/** Answers every request with the transport's own limit. */
export const NO_ROUTE_LIMITS: BodyLimitFor = () => undefined

/** The body limit of the route a request matches; `NO_ROUTE_LIMITS` when no route declares one, so such an app does no lookup. */
export function createBodyLimitFor(routes: RouteTable<RouteEntry>): BodyLimitFor {
  if (!routes.list().some(({ meta }) => meta[BODY_LIMIT_KEY] !== undefined)) return NO_ROUTE_LIMITS
  return (method, target) => {
    const match = routes.find(method, pathOf(target))
    if (match.kind !== RouteOutcome.Found) return undefined
    const limit = match.value.meta[BODY_LIMIT_KEY]
    return typeof limit === 'number' ? limit : undefined
  }
}
