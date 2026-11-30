import type { RouteListing } from '../routing/route-table.ts'
import { RequestPart, type RouteMeta } from '../routing/spec.ts'

/** A feature a route may rely on that a plugin enforces; `app.provide` declares one for code of your own. */
export const Capability = {
  BodyParsing: 'body-parsing',
  Validation: 'validation',
  Auth: 'auth'
} as const

export type Capability = (typeof Capability)[keyof typeof Capability]

interface Requirement {
  applies: (meta: RouteMeta) => boolean
  /** What the route does that needs the capability, as it reads after the method and pattern. */
  need: string
  capability: Capability
  installHint: string
}

const INSTALL_CONTENT_NEGOTIATION = 'install ContentNegotiation'
const INSTALL_VALIDATION = 'install Validation'
const INSTALL_AUTH = 'install Auth, or call app.provide(Capability.Auth) when your own interceptor enforces it'

function schemaRequirement(part: RequestPart, capability: Capability, installHint: string): Requirement {
  return { applies: (meta) => meta[part] !== undefined, need: `declares a ${part} schema`, capability, installHint }
}

// `auth: false` asks for nothing, so only `true` needs an enforcer.
const REQUIREMENTS: readonly Requirement[] = [
  schemaRequirement(RequestPart.Body, Capability.BodyParsing, INSTALL_CONTENT_NEGOTIATION),
  schemaRequirement(RequestPart.Body, Capability.Validation, INSTALL_VALIDATION),
  schemaRequirement(RequestPart.Query, Capability.Validation, INSTALL_VALIDATION),
  schemaRequirement(RequestPart.Params, Capability.Validation, INSTALL_VALIDATION),
  { applies: (meta) => meta.auth === true, need: 'requires auth', capability: Capability.Auth, installHint: INSTALL_AUTH }
]

export function missingCapabilities(routes: readonly RouteListing[], provided: ReadonlySet<Capability>): string[] {
  return routes.flatMap((route) =>
    REQUIREMENTS
      .filter((requirement) => requirement.applies(route.meta) && !provided.has(requirement.capability))
      .map((requirement) =>
        `${route.method} ${route.pattern} ${requirement.need} but nothing provides "${requirement.capability}" (${requirement.installHint})`
      )
  )
}
