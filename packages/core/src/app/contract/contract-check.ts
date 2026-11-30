import type { TSchema } from 'typebox'
import { Compile } from 'typebox/compile'
import { cloneDefined } from '../../support/schema/clone-data.ts'
import { SchemaKeyword } from '../../support/schema/schema-keyword.ts'
import { closedSchema } from './closed-schema.ts'

export type Validator = ReturnType<typeof Compile>
type Violation = ReturnType<Validator['Errors']>[number]

/** Validator keywords whose error lists the undeclared properties of the object at its path. */
const UNDECLARED_PROPERTY_KEYWORDS: ReadonlySet<string> = new Set([SchemaKeyword.AdditionalProperties, SchemaKeyword.UnevaluatedProperties])
const PATH_SEPARATOR = '/'
const NO_VIOLATIONS: readonly string[] = []

/** A validator that refuses what the schema does not declare, an undeclared property included. */
export const closedValidator = (schema: TSchema): Validator => Compile(closedSchema(schema))

function pathsOf(violation: Violation): string[] {
  const undeclared: unknown = UNDECLARED_PROPERTY_KEYWORDS.has(violation.keyword) ? Reflect.get(violation.params, violation.keyword) : undefined
  if (!Array.isArray(undeclared)) return [violation.instancePath]
  return undeclared.map((property) => `${violation.instancePath}${PATH_SEPARATOR}${String(property)}`)
}

/** The paths at which a value, as JSON sends it, breaks the validator's schema; empty when it fits. */
export function contractViolations(validator: Validator, value: unknown): readonly string[] {
  if (validator.Check(value)) return NO_VIOLATIONS
  // JSON leaves out a property whose value is undefined, so it is not a property the client receives.
  const sent = cloneDefined(value)
  if (validator.Check(sent)) return NO_VIOLATIONS
  return [...new Set(validator.Errors(sent).flatMap(pathsOf))]
}
