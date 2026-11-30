import { Compile } from 'typebox/compile'
import type { Static, TObject, TSchema } from 'typebox'
import type { TLocalizedValidationError } from 'typebox/error'
import type { Runtime } from './runtime.ts'

/** One environment variable that is missing or does not fit its schema. The value itself is never quoted. */
export interface ConfigFailure {
  key: string
  reason: string
}

type Config = Static<TObject>

const ERROR_NAME = 'ConfigError'
const ERROR_HEADER = 'Invalid configuration'
const HEADER_SEPARATOR = ': '
const ENTRY_SEPARATOR = '; '
const KEY_REASON_SEPARATOR = ' '
const MISSING_REASON = 'is required'
// TypeBox emits a bare `boolean` entry beside the real violation of a failed schema; it carries no reason.
const TRUE_SCHEMA_KEYWORD = 'boolean'
const INVALID_REASON = 'is invalid'

function describe(failures: readonly ConfigFailure[]): string {
  const entries = failures.map((failure) => failure.key + KEY_REASON_SEPARATOR + failure.reason)
  return ERROR_HEADER + HEADER_SEPARATOR + entries.join(ENTRY_SEPARATOR)
}

/** Thrown by `defineConfig` with every failure at once. */
export class ConfigError extends Error {
  readonly failures: readonly ConfigFailure[]

  constructor(failures: readonly ConfigFailure[]) {
    super(describe(failures))
    this.name = ERROR_NAME
    this.failures = failures
  }
}

function reasonOf(violations: readonly TLocalizedValidationError[]): string {
  return violations.find((violation) => violation.keyword !== TRUE_SCHEMA_KEYWORD)?.message ?? INVALID_REASON
}

/**
 * One key is checked on its own, so it yields at most one failure however many violations or union branches it has.
 * A valid value is stored in `into`; an absent key stores nothing and yields no failure.
 */
function settleKey(key: string, property: TSchema, raw: string | undefined, into: Config): ConfigFailure | undefined {
  const validator = Compile(property)
  const defaulted = validator.Default(raw)
  if (defaulted === undefined) return undefined
  const value = validator.Convert(defaulted)
  if (!validator.Check(value)) return { key, reason: reasonOf(validator.Errors(value)) }
  // Defined rather than assigned: a schema key such as `__proto__` must become an own property, not the prototype.
  Object.defineProperty(into, key, { value, enumerable: true, writable: true, configurable: true })
  return undefined
}

/**
 * Reads one environment variable per schema property, applies defaults, converts text to the property's type and checks
 * it. Throws a `ConfigError` listing every missing or invalid key; returns the typed configuration.
 */
export function defineConfig<S extends TObject>(schema: S, env: Runtime['env']): Static<S> {
  const required = new Set<string>(schema.required ?? [])
  const config: Config = {}
  const failures: ConfigFailure[] = []
  for (const [key, property] of Object.entries(schema.properties)) {
    const failure = settleKey(key, property, env[key], config)
    if (failure !== undefined) failures.push(failure)
    else if (required.has(key) && !Object.hasOwn(config, key)) failures.push({ key, reason: MISSING_REASON })
  }
  if (failures.length > 0) throw new ConfigError(failures)
  return config as Static<S>
}
