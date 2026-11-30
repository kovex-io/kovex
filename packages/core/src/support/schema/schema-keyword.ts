/** The JSON Schema keywords by which a schema says what to do with properties it does not list. */
export const SchemaKeyword = {
  AdditionalProperties: 'additionalProperties',
  PatternProperties: 'patternProperties',
  UnevaluatedProperties: 'unevaluatedProperties'
} as const

/** The JSON Schema keywords under which a schema holds other schemas. */
export const SchemaChild = {
  Properties: 'properties',
  Items: 'items',
  PrefixItems: 'prefixItems',
  AnyOf: 'anyOf',
  OneOf: 'oneOf',
  AllOf: 'allOf',
  Definitions: '$defs',
  LegacyDefinitions: 'definitions'
} as const

/** Keywords holding one schema or a list of schemas, each describing a value of its own. */
export const VALUE_SCHEMAS = [SchemaChild.Items, SchemaChild.PrefixItems, SchemaKeyword.AdditionalProperties] as const
/** Keywords holding a list of schemas that describe the same value as the node they sit on. */
export const SAME_VALUE_SCHEMAS = [SchemaChild.AnyOf, SchemaChild.OneOf] as const
/** Keywords holding schemas by name. */
export const NAMED_SCHEMAS = [SchemaChild.Properties, SchemaKeyword.PatternProperties] as const

export type SchemaNode = Record<string, unknown>

export const isSchemaNode = (value: unknown): value is SchemaNode => typeof value === 'object' && value !== null && !Array.isArray(value)
