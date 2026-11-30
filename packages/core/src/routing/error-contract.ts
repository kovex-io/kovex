import type { TSchema } from 'typebox'
import { RESPONSE_KEY } from './spec.ts'
import { errorEntriesOf, type ErrorEntry } from '../support/errors/error-entry.ts'
import { HttpStatus, reasonPhrase } from '../support/http/status.ts'
import type { RouteListing } from './route-table.ts'

/** An error status a plugin can answer with, and the routes it can answer it on. Without `appliesTo`: every route. */
export interface ErrorContribution {
  readonly status: number
  readonly description?: string
  readonly appliesTo?: (route: RouteListing) => boolean
}

/** Where a route's error statuses are declared: the app's error entries and the plugins' contributions. */
export interface ErrorSources {
  readonly appEntries: readonly ErrorEntry[]
  readonly contributions: readonly ErrorContribution[]
}

/** Everything a document of the API needs to describe the errors of a route: who declares them, and their one body. */
export interface ErrorContract extends ErrorSources {
  readonly body: { readonly schema: TSchema; readonly contentType: string }
}

/** An error status a route can send, with its description for the API document. */
export interface ErrorStatus {
  readonly status: number
  readonly description: string
}

interface DeclaredStatus {
  readonly status: number
  readonly description?: string
}

const ALWAYS_POSSIBLE: DeclaredStatus = { status: HttpStatus.InternalServerError }

const conflictMessage = (route: RouteListing, status: number): string =>
  `${route.method} ${route.pattern}: status ${status} is declared in "${RESPONSE_KEY}" and is also an error status of this route; one status has one body`

const applies = (contribution: ErrorContribution, route: RouteListing): boolean =>
  contribution.appliesTo === undefined || contribution.appliesTo(route)

/** Every error status the route can send, ascending, one per status: its entries, the app's, the contributions that apply, and 500. */
export function errorStatusesOf(route: RouteListing, sources: ErrorSources): ErrorStatus[] {
  const declared: readonly DeclaredStatus[] = [
    ...errorEntriesOf(route.meta),
    ...sources.appEntries,
    ...sources.contributions.filter((contribution) => applies(contribution, route)),
    ALWAYS_POSSIBLE
  ]
  const descriptions = new Map<number, string | undefined>()
  for (const { status, description } of declared) descriptions.set(status, descriptions.get(status) ?? description)
  return [...descriptions]
    .sort(([left], [right]) => left - right)
    .map(([status, description]) => ({ status, description: description ?? reasonPhrase(status) }))
}

function responseSchemas(route: RouteListing): [status: number, schema: unknown][] {
  const response = route.meta[RESPONSE_KEY]
  if (typeof response !== 'object' || response === null) return []
  return Object.entries(response).map(([status, schema]): [number, unknown] => [Number(status), schema])
}

/** One message per status declared in `response` with a schema other than `errorSchema` that is also an error status of its route. */
export function responseConflicts(routes: readonly RouteListing[], sources: ErrorSources, errorSchema: TSchema): string[] {
  return routes.flatMap((route) => {
    const errorStatuses = new Set(errorStatusesOf(route, sources).map((entry) => entry.status))
    return responseSchemas(route)
      .filter(([status, schema]) => schema !== errorSchema && errorStatuses.has(status))
      .map(([status]) => conflictMessage(route, status))
  })
}
