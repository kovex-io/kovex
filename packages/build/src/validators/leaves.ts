export interface PrepareNode {
  kind: 'object' | 'leaf' | 'array' | 'union'
  children?: Map<string, PrepareNode>
  open?: boolean
  strategy?: LeafStrategy
  item?: PrepareNode
  optional?: boolean
  // A tagged union: the tag's key, and the object node each tag value selects.
  discriminator?: string
  branches?: Map<string, PrepareNode>
}

export interface LeafStrategy {
  readonly kind: string
  emit(read: string, write: string, coerce: boolean): string
}

const PROTOTYPE_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype']

function isPrototypeKey(key: string): boolean {
  return PROTOTYPE_KEYS.includes(key)
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const isLiteral = (value: unknown): value is string | number => typeof value === 'string' || typeof value === 'number'

function getTypeName(schema: unknown): string | undefined {
  if (!isRecord(schema)) return undefined
  return typeof schema.type === 'string' ? schema.type : undefined
}

function getConstValue(schema: unknown): string | number | undefined {
  if (!isRecord(schema)) return undefined
  return isLiteral(schema.const) ? schema.const : undefined
}

function getEnumValues(schema: unknown): readonly (string | number)[] | undefined {
  if (!isRecord(schema)) return undefined
  const values: unknown = schema.enum
  return Array.isArray(values) && values.every(isLiteral) ? values : undefined
}

const stringStrategy: LeafStrategy = {
  kind: 'string',
  emit(read: string, write: string, _coerce: boolean) {
    return `if (typeof ${read} !== 'string') return undefined; ${write} = ${read};`
  }
}

const integerStrategy: LeafStrategy = {
  kind: 'integer',
  emit(read: string, write: string, coerce: boolean) {
    if (coerce) {
      // Text must be the number's canonical form, so the conversion gives back the text exactly.
      return `if (typeof ${read} === 'string') { const n = Number(${read}); if (!Number.isInteger(n) || String(n) !== ${read}) return undefined; ${write} = n; } else if (typeof ${read} === 'number' && Number.isInteger(${read})) { ${write} = ${read}; } else { return undefined; }`
    }
    return `if (typeof ${read} !== 'number' || !Number.isInteger(${read})) return undefined; ${write} = ${read};`
  }
}

const numberStrategy: LeafStrategy = {
  kind: 'number',
  emit(read: string, write: string, coerce: boolean) {
    if (coerce) {
      // Text must be the number's canonical form, so the conversion gives back the text exactly.
      return `if (typeof ${read} === 'string') { const n = Number(${read}); if (!Number.isFinite(n) || String(n) !== ${read}) return undefined; ${write} = n; } else if (typeof ${read} === 'number' && Number.isFinite(${read})) { ${write} = ${read}; } else { return undefined; }`
    }
    return `if (typeof ${read} !== 'number' || !Number.isFinite(${read})) return undefined; ${write} = ${read};`
  }
}

const booleanStrategy: LeafStrategy = {
  kind: 'boolean',
  emit(read: string, write: string, coerce: boolean) {
    if (coerce) {
      return `if (typeof ${read} !== 'string') return undefined; if (${read} !== 'true' && ${read} !== 'false') return undefined; ${write} = ${read} === 'true';`
    }
    return `if (typeof ${read} !== 'boolean') return undefined; ${write} = ${read};`
  }
}

function makeConstStrategy(value: string | number | boolean): LeafStrategy {
  return {
    kind: 'scalar-const',
    emit(read: string, write: string, _coerce: boolean) {
      return `if (${read} !== ${JSON.stringify(value)}) return undefined; ${write} = ${read};`
    }
  }
}

function makeEnumStrategy(values: readonly (string | number)[]): LeafStrategy {
  return {
    kind: 'scalar-enum',
    emit(read: string, write: string, _coerce: boolean) {
      return `if (!${JSON.stringify(values)}.includes(${read})) return undefined; ${write} = ${read};`
    }
  }
}

const NULL_TYPE = 'null'

function makeNullableStrategy(inner: LeafStrategy): LeafStrategy {
  return {
    kind: `nullable-${inner.kind}`,
    emit(read: string, write: string, coerce: boolean) {
      return `if (${read} === null) { ${write} = null; } else { ${inner.emit(read, write, coerce)} }`
    }
  }
}

const NULLABLE_MEMBER_COUNT = 2

// A union of exactly one scalar and null, such as Type.Union([Type.String(), Type.Null()]).
function nullableOf(members: readonly unknown[], coerce: boolean): LeafStrategy | undefined {
  if (members.length !== NULLABLE_MEMBER_COUNT) return undefined
  const [first, second] = members
  const scalar = getTypeName(second) === NULL_TYPE ? first : getTypeName(first) === NULL_TYPE ? second : undefined
  if (scalar === undefined || literalRefusal(scalar, coerce) !== undefined) return undefined
  const inner = getLeafStrategy(scalar)
  return inner && makeNullableStrategy(inner)
}

// A union of literal values, such as Type.Union([Type.Literal('a'), Type.Literal('b')]) or numeric literals, is an enum.
export function getUnionStrategy(schema: unknown, coerce: boolean): LeafStrategy | undefined {
  const members = getAnyOf(schema)
  if (members === undefined || members.length === 0) return undefined
  const literals = members.map(getConstValue)
  if (literals.every((value): value is string | number => value !== undefined)) return makeEnumStrategy(literals)
  return nullableOf(members, coerce)
}

function getAnyOf(schema: unknown): readonly unknown[] | undefined {
  if (!isRecord(schema)) return undefined
  const anyOf: unknown = schema.anyOf
  return Array.isArray(anyOf) ? anyOf : undefined
}

// A scalar leaf, or a union the fast path can express; anything else has no strategy.
export function getScalarStrategy(schema: unknown, coerce: boolean): LeafStrategy | undefined {
  if (literalRefusal(schema, coerce) !== undefined) return undefined
  return getLeafStrategy(schema) ?? getUnionStrategy(schema, coerce)
}

export const LiteralMessage = {
  mixed: 'union mixes string and number literals',
  numericQuery: 'numeric literals have no fast path for query parameters'
} as const

// Every literal value the schema allows: a const, an enum, or a union of consts. Undefined when it is not a literal.
function literalValues(schema: unknown): readonly (string | number)[] | undefined {
  const constValue = getConstValue(schema)
  if (constValue !== undefined) return [constValue]
  const enumValues = getEnumValues(schema)
  if (enumValues !== undefined) return enumValues
  const members = getAnyOf(schema)
  if (members === undefined || members.length === 0) return undefined
  const literals = members.map(getConstValue)
  return literals.every((value): value is string | number => value !== undefined) ? literals : undefined
}

// Why a literal schema cannot be on the fast path, or undefined when it can. Numbers from a query arrive as strings,
// and the rule for matching them to numeric literals is not decided, so numeric literals stay on the generic path there.
export function literalRefusal(schema: unknown, coerce: boolean): string | undefined {
  const values = literalValues(schema)
  if (values === undefined) return undefined
  const hasNumber = values.some((value) => typeof value === 'number')
  const hasString = values.some((value) => typeof value === 'string')
  if (hasNumber && hasString) return LiteralMessage.mixed
  if (hasNumber && coerce) return LiteralMessage.numericQuery
  return undefined
}

export const LeafRuleMessage = {
  unmatched: 'a leaf rule was asked for a strategy for a schema it does not match'
} as const

const unmatched = (): never => {
  throw new Error(LeafRuleMessage.unmatched)
}

/** One way a schema is a leaf: whether it is one, and the strategy that reads it. */
export interface LeafRule {
  matches(schema: unknown): boolean
  strategy(schema: unknown): LeafStrategy
}

const typeRule = (type: string, strategy: LeafStrategy): LeafRule => ({
  matches: (schema) => getTypeName(schema) === type,
  strategy: () => strategy
})

// The first match wins, so a const or an enum is read as such even when it also names a type.
export const LEAF_RULES: readonly LeafRule[] = [
  {
    matches: (schema) => getConstValue(schema) !== undefined,
    strategy: (schema) => makeConstStrategy(getConstValue(schema) ?? unmatched())
  },
  {
    matches: (schema) => getEnumValues(schema) !== undefined,
    strategy: (schema) => makeEnumStrategy(getEnumValues(schema) ?? unmatched())
  },
  typeRule('string', stringStrategy),
  typeRule('integer', integerStrategy),
  typeRule('number', numberStrategy),
  typeRule('boolean', booleanStrategy)
]

export function getLeafStrategy(schema: unknown): LeafStrategy | undefined {
  return LEAF_RULES.find((rule) => rule.matches(schema))?.strategy(schema)
}

export { isPrototypeKey, PROTOTYPE_KEYS }