import { IsSchema, type TSchema } from 'typebox'
import { NAMED_SCHEMAS, SAME_VALUE_SCHEMAS, SchemaChild, SchemaKeyword, VALUE_SCHEMAS, isSchemaNode, type SchemaNode } from '../../support/schema/schema-keyword.ts'

const Keyword = {
  ...SchemaKeyword,
  AllOf: SchemaChild.AllOf,
  Properties: SchemaChild.Properties,
  Type: 'type'
} as const

const OBJECT_TYPE = 'object'
/** Keywords by which a schema itself says what to do with properties it does not list. */
const OWN_CHOICES = Object.values(SchemaKeyword)
const DEFINITIONS = SchemaChild.Definitions
const REFERENCE = '$ref'
const IDENTIFIER = '$id'
const POINTER_SEPARATOR = '/'
const LOCAL_POINTER = `#${POINTER_SEPARATOR}${DEFINITIONS}${POINTER_SEPARATOR}`
/** Names the copy of a definition that the members of an allOf refer to. */
const OPEN_COPY_SUFFIX = '.sharing-a-value'
const NOT_A_SCHEMA = 'closedSchema: the closed copy is not a schema'

type Node = SchemaNode

// TypeBox keeps a schema's kind in a key that is not enumerable, so a spread would lose it.
// The copy of a frozen schema must still take the closing keyword, so every key of the copy can be written.
function copyOf(node: Node): Node {
  const descriptors = Object.getOwnPropertyDescriptors(node)
  for (const descriptor of Object.values(descriptors)) {
    descriptor.configurable = true
    if (descriptor.get === undefined && descriptor.set === undefined) descriptor.writable = true
  }
  return Object.defineProperties({}, descriptors)
}

const isObjectSchema = (node: Node): boolean => node[Keyword.Type] === OBJECT_TYPE || Keyword.Properties in node
const makesItsOwnChoice = (node: Node): boolean => OWN_CHOICES.some((keyword) => keyword in node)

// Every member of an allOf sees the whole value, so closing one would refuse the properties of the others:
// the node holding the allOf refuses what no member declares.
function closeSelf(node: Node, standsAlone: boolean): void {
  if (!standsAlone || makesItsOwnChoice(node)) return
  if (Keyword.AllOf in node) node[Keyword.UnevaluatedProperties] = false
  else if (isObjectSchema(node)) node[Keyword.AdditionalProperties] = false
}

/** Replaces the schema, or each schema of the list, under a key with its closed copy. */
function closeAt(holder: Node, key: string, standsAlone: boolean): void {
  const held = holder[key]
  if (Array.isArray(held)) holder[key] = held.map((member) => (isSchemaNode(member) ? closed(member, standsAlone) : member))
  else if (isSchemaNode(held)) holder[key] = closed(held, standsAlone)
}

function closeNamedAt(holder: Node, key: string): void {
  const named = holder[key]
  if (!isSchemaNode(named)) return
  const copy = copyOf(named)
  for (const name of Object.keys(copy)) closeAt(copy, name, true)
  holder[key] = copy
}

const definitionNamed = (reference: string): string => reference.slice(reference.lastIndexOf(POINTER_SEPARATOR) + 1)
const isLocalReference = (reference: string): boolean => reference === definitionNamed(reference) || reference === LOCAL_POINTER + definitionNamed(reference)
const localReferenceOf = (node: unknown): string | undefined => {
  const reference: unknown = isSchemaNode(node) ? node[REFERENCE] : undefined
  return typeof reference === 'string' && isLocalReference(reference) ? reference : undefined
}

/** Keywords whose schemas describe the same value as the node they sit on, so a member of an allOf reaches the references under them. */
const SHARING_KEYWORDS = [...SAME_VALUE_SCHEMAS, Keyword.AllOf] as const

/** The names of the definitions a member of an allOf refers to: its own and those under its unions and nested allOf, the references `pointAtOpenCopy` rewrites. */
function definitionsOfAMember(member: unknown, found: Set<string>): void {
  const reference = localReferenceOf(member)
  if (reference !== undefined) found.add(definitionNamed(reference))
  if (!isSchemaNode(member)) return
  for (const keyword of SHARING_KEYWORDS) {
    const held = member[keyword]
    for (const inner of Array.isArray(held) ? held : []) definitionsOfAMember(inner, found)
  }
}

/** The names of the definitions referred to by a member of an allOf, anywhere under the node. */
function definitionsSharingAValue(node: unknown, found: Set<string> = new Set()): Set<string> {
  if (Array.isArray(node)) for (const member of node) definitionsSharingAValue(member, found)
  if (!isSchemaNode(node)) return found
  const members = node[Keyword.AllOf]
  for (const member of Array.isArray(members) ? members : []) definitionsOfAMember(member, found)
  for (const value of Object.values(node)) definitionsSharingAValue(value, found)
  return found
}

function openCopyOf(definition: Node): Node {
  const copy = closed(definition, false)
  const id = copy[IDENTIFIER]
  if (typeof id === 'string') copy[IDENTIFIER] = id + OPEN_COPY_SUFFIX
  return copy
}

// A definition that is a member of an allOf describes its value together with the other members, like a member written in place.
// Such a member is pointed at an open copy of the definition, so a reference standing alone still meets the closed one.
function closeDefinitions(holder: Node): void {
  const definitions = holder[DEFINITIONS]
  if (!isSchemaNode(definitions)) return
  const copy = copyOf(definitions)
  for (const name of Object.keys(copy)) closeAt(copy, name, true)
  for (const name of definitionsSharingAValue(holder)) {
    const definition = definitions[name]
    if (isSchemaNode(definition)) copy[name + OPEN_COPY_SUFFIX] = openCopyOf(definition)
  }
  holder[DEFINITIONS] = copy
}

function pointAtOpenCopy(member: Node): void {
  const reference = localReferenceOf(member)
  if (reference !== undefined) member[REFERENCE] = reference + OPEN_COPY_SUFFIX
}

/** `standsAlone` is false for a schema that describes its value together with others (a member of an allOf). */
function closed(schema: Node, standsAlone: boolean): Node {
  const copy = copyOf(schema)
  // Before anything under the copy is closed: the definitions are found by the references as the schema wrote them.
  closeDefinitions(copy)
  for (const keyword of VALUE_SCHEMAS) closeAt(copy, keyword, true)
  for (const keyword of SAME_VALUE_SCHEMAS) closeAt(copy, keyword, standsAlone)
  for (const keyword of NAMED_SCHEMAS) closeNamedAt(copy, keyword)
  closeAt(copy, Keyword.AllOf, false)
  if (!standsAlone) pointAtOpenCopy(copy)
  closeSelf(copy, standsAlone)
  return copy
}

/** A copy of the schema in which every object refuses properties it does not declare, unless the schema itself says what to do with them. */
export function closedSchema(schema: TSchema): TSchema {
  const copy = isSchemaNode(schema) ? closed(schema, true) : schema
  if (!IsSchema(copy)) throw new TypeError(NOT_A_SCHEMA)
  return copy
}
