import type { PrepareNode } from './leaves.ts'
import { getScalarStrategy, isPrototypeKey, literalRefusal } from './leaves.ts'
import { isRecord, MAX_PREPARE_NODES, RefMessage, resolveRef, rootContext, spendNode, type AnalysisContext, type RefResult, type Schema } from './refs.ts'

type Analysis = { ok: true; node: PrepareNode } | { ok: false; reason: string }
type Options = { coerce: boolean }

// Every refusal the analyzer reports. A reason names the schema part that cannot be on the fast path.
export const AnalyzeMessage = {
  rootNotObject: 'root must be an object schema',
  arrayItemsNotSchema: 'array items must be a schema',
  unknownType: 'unsupported type "unknown"',
  unionKeyword: 'unsupported keyword "union"',
  arrayKeyword: 'unsupported keyword "array"',
  unsupportedProperty: (key: string): string => `unsupported property name "${key}"`,
  unsupportedKeyword: (keyword: string): string => `unsupported keyword "${keyword}"`,
  unsupportedType: (type: string): string => `unsupported type "${type}"`,
  arrayItemNotScalar: (type: string): string => `array items must be scalars, not "${type}"`,
  unionWithoutTag: 'union of objects has no literal key that tells the members apart',
  unionOfObjectsRequired: 'union members must all be objects'
} as const
// Keywords the fast path does not express, at the root or nested: a schema that uses one stays on the generic path.
const UNSUPPORTED_KEYWORDS = ['oneOf', 'allOf', 'not', 'patternProperties'] as const

export function analyzeSchema(schema: unknown, options: Options): Analysis {
  if (!isRecord(schema)) return { ok: false, reason: AnalyzeMessage.rootNotObject }
  return analyzeObject(schema, rootContext(schema), options)
}

// An object schema, possibly reached through `$ref`s. Nested objects are never coerced, so they get `coerce: false`.
function analyzeObject(schema: unknown, context: AnalysisContext, options: Options): Analysis {
  if (!spendNode(context)) return { ok: false, reason: RefMessage.tooLarge(MAX_PREPARE_NODES) }
  const resolved = resolveRef(schema, context, AnalyzeMessage.rootNotObject)
  if (!resolved.ok) return resolved
  const shape = objectShape(resolved.schema)
  if (!shape.ok) return shape
  return analyzeChildren(shape.properties, shape.required, options, shape.open, resolved.context)
}

type Shape =
  | { ok: true; properties: Schema; required: readonly string[]; open: boolean }
  | { ok: false; reason: string }

function objectShape(schema: unknown): Shape {
  if (!isRecord(schema)) return { ok: false, reason: AnalyzeMessage.rootNotObject }
  const protoProblem = prototypeKeyProblem(schema.properties)
  if (protoProblem !== undefined) return { ok: false, reason: protoProblem }
  const keywordProblem = rootKeywordProblem(schema)
  if (keywordProblem !== undefined) return { ok: false, reason: keywordProblem }
  if (!isRecord(schema.properties)) return { ok: false, reason: AnalyzeMessage.rootNotObject }
  return {
    ok: true,
    properties: schema.properties,
    required: stringArray(schema.required),
    open: schema.additionalProperties === true
  }
}

function stringArray(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

function prototypeKeyProblem(properties: unknown): string | undefined {
  if (!isRecord(properties)) return undefined
  const key = Object.keys(properties).find(isPrototypeKey)
  return key === undefined ? undefined : AnalyzeMessage.unsupportedProperty(key)
}

function rootKeywordProblem(schema: Schema): string | undefined {
  if (schema.anyOf !== undefined) return AnalyzeMessage.unionKeyword
  const keyword = UNSUPPORTED_KEYWORDS.find((kw) => schema[kw] !== undefined)
  if (keyword !== undefined) return AnalyzeMessage.unsupportedKeyword(keyword)
  if (schema.type === 'array') return AnalyzeMessage.arrayKeyword
  return undefined
}

// The children of an object schema. An open object (additionalProperties true) copies unknown keys through.
function analyzeChildren(
  properties: Schema,
  required: readonly string[],
  options: Options,
  open: boolean,
  context: AnalysisContext
): Analysis {
  const requiredKeys = new Set<string>(required)
  const children = new Map<string, PrepareNode>()
  for (const [key, propSchema] of Object.entries(properties)) {
    const node = propertyNode(key, propSchema, !requiredKeys.has(key), options, context)
    if (!node.ok) return node
    children.set(key, node.node)
  }
  return { ok: true, node: { kind: 'object', children, open } }
}

// A nested object is always allowed and its leaves never coerce; any other property is a leaf strategy.
function propertyNode(key: string, propSchema: unknown, isOptional: boolean, options: Options, context: AnalysisContext): Analysis {
  if (isPrototypeKey(key)) return { ok: false, reason: AnalyzeMessage.unsupportedProperty(key) }
  const resolved = resolveRef(propSchema, context, AnalyzeMessage.unknownType)
  if (!resolved.ok) return resolved
  return schemaNode(resolved.schema, resolved.context, isOptional, options)
}

function schemaNode(schema: Schema, context: AnalysisContext, isOptional: boolean, options: Options): Analysis {
  const problem = nestedKeyProblem(schema) ?? combinatorProblem(schema)
  if (problem !== undefined) return { ok: false, reason: problem }
  if (schema.type === 'array') return arrayNode(schema, isOptional, options, context)
  if (schema.type === 'object' && schema.properties) {
    const nested = analyzeObject(schema, context, { coerce: false })
    return nested.ok ? { ok: true, node: { ...nested.node, optional: isOptional } } : nested
  }
  const strategy = getScalarStrategy(schema, options.coerce)
  const literalDecided = literalRefusal(schema, options.coerce) !== undefined
  if (!strategy && Array.isArray(schema.anyOf) && !literalDecided) return taggedUnionNode(schema.anyOf, isOptional, context)
  if (!strategy) return { ok: false, reason: unsupportedReason(schema, options) }
  return { ok: true, node: { kind: 'leaf', strategy, optional: isOptional } }
}

// Prototype keys in a nested object's properties are refused, as at the root.
function nestedKeyProblem(schema: Schema): string | undefined {
  return prototypeKeyProblem(schema.properties)
}

function combinatorProblem(schema: Schema): string | undefined {
  const keyword = UNSUPPORTED_KEYWORDS.find((kw) => schema[kw] !== undefined)
  return keyword === undefined ? undefined : AnalyzeMessage.unsupportedKeyword(keyword)
}

// A union of objects that each name the same literal key with a different value: the tag selects the branch.
function taggedUnionNode(members: readonly unknown[], isOptional: boolean, context: AnalysisContext): Analysis {
  const resolved = members.map((member) => resolveRef(member, context, AnalyzeMessage.unionOfObjectsRequired))
  const failure = resolved.find((member) => !member.ok)
  if (failure !== undefined && !failure.ok) return failure
  const objects = resolved.flatMap((member) => (member.ok && isRecord(member.schema) && member.schema.type === 'object' ? [{ schema: member.schema, context: member.context }] : []))
  if (objects.length !== members.length) return { ok: false, reason: AnalyzeMessage.unionOfObjectsRequired }
  const key = tagKey(objects.map((object) => object.schema))
  if (key === undefined) return { ok: false, reason: AnalyzeMessage.unionWithoutTag }
  const branches = new Map<string, PrepareNode>()
  for (const object of objects) {
    const tag = tagValue(object.schema, key)
    const branch = analyzeObject(object.schema, object.context, { coerce: false })
    if (tag === undefined || !branch.ok) return { ok: false, reason: branch.ok ? AnalyzeMessage.unionWithoutTag : branch.reason }
    branches.set(tag, { ...branch.node, optional: isOptional })
  }
  return { ok: true, node: { kind: 'union', discriminator: key, branches, optional: isOptional } }
}

// A key that every object requires, gives a string literal, and gives a different value in each object.
function tagKey(objects: readonly Schema[]): string | undefined {
  const first = objects[0]
  if (first === undefined || !isRecord(first.properties)) return undefined
  return Object.keys(first.properties).find((key) => {
    const values = objects.map((object) => tagValue(object, key))
    return values.every((value) => value !== undefined) && new Set(values).size === objects.length
  })
}

function tagValue(object: Schema, key: string): string | undefined {
  if (!isRecord(object.properties) || !stringArray(object.required).includes(key)) return undefined
  const property = object.properties[key]
  if (!isRecord(property) || typeof property.const !== 'string') return undefined
  return property.const
}

function unsupportedReason(schema: Schema, options: Options): string {
  const refusal = literalRefusal(schema, options.coerce)
  if (refusal !== undefined) return refusal
  if (schema.anyOf !== undefined) return AnalyzeMessage.unionKeyword
  return AnalyzeMessage.unsupportedType(String(schema.type))
}

// An array is on the fast path when its items are scalars or simple objects; the length and uniqueness rules stay with Check.
function arrayNode(schema: Schema, isOptional: boolean, options: Options, context: AnalysisContext): Analysis {
  const items = schema.items
  if (!isRecord(items)) return { ok: false, reason: AnalyzeMessage.arrayItemsNotSchema }
  const resolved: RefResult = resolveRef(items, context, AnalyzeMessage.arrayItemsNotSchema)
  if (!resolved.ok) return resolved
  return itemNode(resolved.schema, resolved.context, isOptional, options)
}

function itemNode(item: Schema, context: AnalysisContext, isOptional: boolean, options: Options): Analysis {
  if (item.type === 'array') {
    const inner = arrayNode(item, false, options, context)
    return inner.ok ? { ok: true, node: { kind: 'array', item: inner.node, optional: isOptional } } : inner
  }
  if (item.type === 'object' && item.properties) {
    const nested = analyzeObject(item, context, { coerce: false })
    return nested.ok ? { ok: true, node: { kind: 'array', item: nested.node, optional: isOptional } } : nested
  }
  const strategy = getScalarStrategy(item, options.coerce)
  if (!strategy) return { ok: false, reason: literalRefusal(item, options.coerce) ?? AnalyzeMessage.arrayItemNotScalar(String(item.type)) }
  return { ok: true, node: { kind: 'array', item: { kind: 'leaf', strategy }, optional: isOptional } }
}
