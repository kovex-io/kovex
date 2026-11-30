import { NAMED_SCHEMAS, SAME_VALUE_SCHEMAS, SchemaChild, VALUE_SCHEMAS, isSchemaNode } from './schema-keyword.ts'

/** The schema keyword that marks an object schema as an uploaded file, so the API document can show it as binary. */
export const FILE_SCHEMA_MARKER = 'x-kovex-file'

export const carriesFileMarker = (schema: unknown): boolean => isSchemaNode(schema) && schema[FILE_SCHEMA_MARKER] === true

const CHILD_SCHEMAS = [...VALUE_SCHEMAS, ...SAME_VALUE_SCHEMAS, SchemaChild.AllOf] as const
/** A reference is not followed: the definitions are searched instead, so a file behind a $ref still counts. A definition no reference reaches over-counts, which fails closed. */
const NAMED_AND_DEFINED_SCHEMAS = [...NAMED_SCHEMAS, SchemaChild.Definitions, SchemaChild.LegacyDefinitions] as const

const holdsFileIn = (children: unknown): boolean => Array.isArray(children) ? children.some(holdsFile) : holdsFile(children)

/** Whether a body schema has a file field anywhere a value can sit: in a nested object, an array, a tuple, a record, a union, an intersection, a nullable or a definition it refers to. */
export function holdsFile(schema: unknown): boolean {
  if (!isSchemaNode(schema)) return false
  if (carriesFileMarker(schema)) return true
  if (CHILD_SCHEMAS.some((keyword) => holdsFileIn(schema[keyword]))) return true
  return NAMED_AND_DEFINED_SCHEMAS.some((keyword) => {
    const named = schema[keyword]
    return isSchemaNode(named) && Object.values(named).some(holdsFile)
  })
}
