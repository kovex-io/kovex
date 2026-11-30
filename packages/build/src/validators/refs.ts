export type Schema = Readonly<Record<string, unknown>>

// How far a chain of `$ref`s may run before the schema is refused. A longer chain is almost always a mistake.
export const MAX_REF_DEPTH = 32

// The most object nodes one schema may expand to, shared references included. Generated code is proportional to
// the node count, so a graph of shared references that doubles at each level is refused rather than generated.
export const MAX_PREPARE_NODES = 2000

const POINTER_PREFIX = '#/'
const POINTER_SEPARATOR = '/'
const POINTER_ESCAPE_SLASH = '~1'
// A pointer names a definition as '#/<scope>/<name>': exactly two tokens.
const POINTER_TOKEN_COUNT = 2
const POINTER_ESCAPE_TILDE = '~0'
const LOCAL_TOKEN_SEPARATOR = '#'
const DEFINITION_SCOPES = ['$defs', 'definitions'] as const

export const RefMessage = {
  cyclic: (ref: string) => `cyclic $ref "${ref}"`,
  unresolved: (ref: string) => `unresolved $ref "${ref}"`,
  nonLocal: (ref: string) => `non-local $ref "${ref}" is not supported`,
  tooDeep: (limit: number) => `$ref chain is too deep (more than ${limit} steps)`,
  notObject: (ref: string) => `$ref "${ref}" does not point to an object schema`,
  tooLarge: (limit: number) => `schema expands to more than ${limit} nodes through shared $ref definitions`
} as const

export function isRecord(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// The nodes left to analyse for one schema. It is owned by that analysis run and shared by every context it creates.
export interface NodeBudget {
  remaining: number
}

// `root` is the schema whose `$defs` and `definitions` a reference may name. `ancestors` holds the references
// already being expanded on the path to the current schema; it is never mutated, so siblings do not see each other.
export interface AnalysisContext {
  readonly root: Schema
  readonly ancestors: ReadonlySet<string>
  readonly budget: NodeBudget
}

const NO_ANCESTORS: ReadonlySet<string> = new Set<string>()

export function rootContext(root: Schema): AnalysisContext {
  return { root, ancestors: NO_ANCESTORS, budget: { remaining: MAX_PREPARE_NODES } }
}

export function enter(context: AnalysisContext, ref: string): AnalysisContext {
  return { root: context.root, ancestors: new Set([...context.ancestors, ref]), budget: context.budget }
}

// Counts one object node; false when the schema has used up its budget.
export function spendNode(context: AnalysisContext): boolean {
  if (context.budget.remaining <= 0) return false
  context.budget.remaining -= 1
  return true
}

// `schema` is the first schema in the chain that is not a `$ref`, and `context` includes every reference followed.
export type RefResult = { ok: true; schema: Schema; context: AnalysisContext } | { ok: false; reason: string }

// A schema that is not an object cannot be on the fast path; the caller reports `reason` as its refusal.
export function resolveRef(schema: unknown, context: AnalysisContext, reason: string): RefResult {
  let current = schema
  let scope = context
  for (let hops = 0; isRecord(current); hops++) {
    const ref = current.$ref
    if (typeof ref !== 'string') return { ok: true, schema: current, context: scope }
    if (hops >= MAX_REF_DEPTH) return { ok: false, reason: RefMessage.tooDeep(MAX_REF_DEPTH) }
    if (scope.ancestors.has(ref)) return { ok: false, reason: RefMessage.cyclic(ref) }
    const target = lookupDefinition(ref, scope.root)
    if (!target.ok) return target
    scope = enter(scope, ref)
    current = target.schema
  }
  return { ok: false, reason }
}

type Lookup = { ok: true; schema: Schema } | { ok: false; reason: string }
type DefinitionScope = (typeof DEFINITION_SCOPES)[number]
interface Location {
  readonly scopes: readonly DefinitionScope[]
  readonly name: string
}

function lookupDefinition(ref: string, root: Schema): Lookup {
  const location = localLocation(ref)
  if (location === undefined) return { ok: false, reason: RefMessage.nonLocal(ref) }
  for (const scope of location.scopes) {
    const definitions = root[scope]
    if (isRecord(definitions) && Object.hasOwn(definitions, location.name)) {
      const found = definitions[location.name]
      return isRecord(found) ? { ok: true, schema: found } : { ok: false, reason: RefMessage.notObject(ref) }
    }
  }
  return { ok: false, reason: RefMessage.unresolved(ref) }
}

// `#/$defs/Name` or `#/definitions/Name`, or a bare TypeBox name looked up in both scopes. Anything else is not local.
function localLocation(ref: string): Location | undefined {
  if (!ref.startsWith(POINTER_PREFIX)) return bareLocation(ref)
  const tokens = ref.slice(POINTER_PREFIX.length).split(POINTER_SEPARATOR).map(decodeToken)
  const [scope, name] = tokens
  if (tokens.length !== POINTER_TOKEN_COUNT || !isDefinitionScope(scope) || name === undefined) return undefined
  return { scopes: [scope], name }
}

function bareLocation(ref: string): Location | undefined {
  if (ref.includes(POINTER_SEPARATOR) || ref.includes(LOCAL_TOKEN_SEPARATOR) || ref.includes(':')) return undefined
  return { scopes: DEFINITION_SCOPES, name: ref }
}

function isDefinitionScope(value: string | undefined): value is DefinitionScope {
  return DEFINITION_SCOPES.some((scope) => scope === value)
}

function decodeToken(token: string): string {
  return token.split(POINTER_ESCAPE_SLASH).join(POINTER_SEPARATOR).split(POINTER_ESCAPE_TILDE).join('~')
}
