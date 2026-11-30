import { Router, type RouteMatch } from './router.ts'
import type { RouteMeta } from './spec.ts'

/** A registered route as `app.routes()` lists it: the upper-case method, the pattern and the route's metadata. */
export interface RouteListing {
  method: string
  pattern: string
  meta: RouteMeta
}

/** Routes plus their descriptive listing (for docs/tooling), kept in sync in one place. */
export class RouteTable<T> {
  readonly #router = new Router<T>()
  readonly #listing: RouteListing[] = []

  add(method: string, pattern: string, value: T, meta: RouteMeta = {}): void {
    const m = method.toUpperCase()
    this.#router.add(m, pattern, value) // throws on duplicates before anything is listed
    this.#listing.push({ method: m, pattern, meta })
  }

  find(method: string, path: string): RouteMatch<T> {
    return this.#router.find(method, path)
  }

  list(): RouteListing[] {
    return this.#listing.map((r) => ({ ...r }))
  }
}
