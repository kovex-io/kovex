import { Compile } from 'typebox/compile'
import { IsSchema, type TSchema } from 'typebox'
import type { TLocalizedValidationError } from 'typebox/error'
import { Capability } from '../../app/capabilities.ts'
import type { Plugin } from '../../app/plugin.ts'
import type { Ctx } from '../../context/ctx.ts'
import type { Reply } from '../../context/reply.ts'
import { REQUEST_PARTS, RequestPart, type MatchedRoute, type RouteMeta } from '../../routing/spec.ts'
import { HttpError } from '../../support/errors/errors.ts'
import { ErrorCode } from '../../support/errors/error-code.ts'
import { SchemaKeyword } from '../../support/schema/schema-keyword.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { artifactKey, type ArtifactLookup } from '../../app/artifacts.ts'
import { routeKey } from '../../routing/route-key.ts'
import { cloneData } from '../../support/schema/clone-data.ts'
import { Phase, type Interceptor } from '../../app/request/pipeline.ts'
import type { Validator } from '../../app/contract/contract-check.ts'

export { RequestPart }

/** What Validation does with a property the schema does not declare: refuse the request, remove it, or keep it. */
export const UnknownKeys = {
  Reject: 'reject',
  Strip: 'strip',
  Keep: 'keep'
} as const

export type UnknownKeys = (typeof UnknownKeys)[keyof typeof UnknownKeys]

/** One reason a request part was refused: the part, the JSON Pointer to the value, and the message. */
export interface FieldError {
  in: RequestPart
  path: string
  message: string
}

/** The error a refused request is answered with; `errors` lists the reasons, also sent as the body's `details`. */
export class ValidationError extends HttpError {
  readonly errors: readonly FieldError[]

  constructor(status: number, errors: FieldError[]) {
    super(status, ValidationMessage.failed, { detail: ValidationMessage.failed, code: ErrorCode.ValidationFailed, details: errors.map((error) => ({ ...error })) })
    this.name = 'ValidationError'
    this.errors = errors
  }
}

export interface ValidationConfig {
  /** Default `reject`. */
  unknownKeys?: UnknownKeys
  /** Convert text values (path parameters, query, form fields) to the schema's types. Default true. */
  coerce?: boolean
  /** The status of a refusal. Default 422. */
  status?: number
  /** Most reasons listed in a refusal, a non-negative safe integer. Default 20. */
  maxErrors?: number
  /** Answers a refused request instead of the error reply; return `undefined` to keep the default. */
  onInvalid?: (error: ValidationError, ctx: Ctx) => Reply | undefined
}

export interface Settings {
  unknownKeys: UnknownKeys
  coerce: boolean
  status: number
  maxErrors: number
  onInvalid: ValidationConfig['onInvalid']
}

const PLUGIN_NAME = 'validation'
const ValidationMessage = {
  failed: 'Request validation failed',
  unknownProperty: 'unknown property',
  notCanonical: 'must be written in canonical form (no padding, sign, exponent or leading zeros)',
  required: (part: RequestPart): string => `${part} is required`,
  invalidMaxErrors: (maxErrors: number): string => `Validation maxErrors must be a non-negative safe integer, got ${maxErrors}`,
  notASchema: (part: RequestPart, route: string): string => `${route} declares a ${part} that is not a schema`
} as const
const ROOT_PATH = ''
const DEFAULT_MAX_ERRORS = 20
const JsonPointer = { Separator: '/', Escape: '~', EscapedEscape: '~0', EscapedSeparator: '~1' } as const
const REDUNDANT_ERROR_KEYWORD = 'boolean'
const ADDITIONAL_PROPERTIES_KEYWORD = SchemaKeyword.AdditionalProperties

const DEFAULT_SETTINGS: Settings = {
  unknownKeys: UnknownKeys.Reject,
  coerce: true,
  status: HttpStatus.UnprocessableContent,
  maxErrors: DEFAULT_MAX_ERRORS,
  onInvalid: undefined
}

function resolvedSettings(config: ValidationConfig | void): Settings {
  const settings: Settings = {
    unknownKeys: config?.unknownKeys ?? DEFAULT_SETTINGS.unknownKeys,
    coerce: config?.coerce ?? DEFAULT_SETTINGS.coerce,
    status: config?.status ?? DEFAULT_SETTINGS.status,
    maxErrors: config?.maxErrors ?? DEFAULT_SETTINGS.maxErrors,
    onInvalid: config?.onInvalid
  }
  if (!Number.isSafeInteger(settings.maxErrors) || settings.maxErrors < 0) throw new RangeError(ValidationMessage.invalidMaxErrors(settings.maxErrors))
  return settings
}

/** Compiles each schema once and returns its validator. */
export class ValidatorCache {
  readonly #validators = new WeakMap<TSchema, Validator>()

  get(schema: TSchema): Validator {
    let validator = this.#validators.get(schema)
    if (validator === undefined) {
      validator = Compile(schema)
      this.#validators.set(schema, validator)
    }
    return validator
  }
}

const escapePointerSegment = (segment: string): string =>
  segment.replaceAll(JsonPointer.Escape, JsonPointer.EscapedEscape).replaceAll(JsonPointer.Separator, JsonPointer.EscapedSeparator)
const childPointer = (pointer: string, key: string): string => `${pointer}${JsonPointer.Separator}${escapePointerSegment(key)}`

// Bytes (an uploaded file's Buffer) are a leaf: walking them would visit every index of the file.
const isContainer = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)

function nonCanonicalCoercions(original: unknown, converted: unknown, part: RequestPart, pointer: string): FieldError[] {
  if (typeof original === 'string' && typeof converted !== 'string') {
    return String(converted) === original ? [] : [{ in: part, path: pointer, message: ValidationMessage.notCanonical }]
  }
  if (!isContainer(original) || !isContainer(converted)) return []
  return Object.keys(converted).flatMap((key) => nonCanonicalCoercions(original[key], converted[key], part, childPointer(pointer, key)))
}

function unknownKeyErrors(value: unknown, cleaned: unknown, part: RequestPart, pointer: string): FieldError[] {
  if (!isContainer(value)) return []
  const kept = isContainer(cleaned) ? cleaned : {}
  return Object.keys(value).flatMap((key) =>
    Object.hasOwn(kept, key)
      ? unknownKeyErrors(value[key], kept[key], part, childPointer(pointer, key))
      : [{ in: part, path: childPointer(pointer, key), message: ValidationMessage.unknownProperty }]
  )
}

function schemaViolations(part: RequestPart, violations: readonly TLocalizedValidationError[]): FieldError[] {
  return violations
    .filter((violation) => violation.keyword !== REDUNDANT_ERROR_KEYWORD)
    .flatMap((violation) =>
      violation.keyword === ADDITIONAL_PROPERTIES_KEYWORD
        ? violation.params.additionalProperties.map((key) => ({
          in: part, path: childPointer(violation.instancePath, key), message: ValidationMessage.unknownProperty
        }))
        : [{ in: part, path: violation.instancePath, message: violation.message }]
    )
}

function withoutDuplicates(errors: FieldError[]): FieldError[] {
  const seen = new Set<string>()
  return errors.filter((error) => {
    const identity = JSON.stringify([error.in, error.path, error.message])
    if (seen.has(identity)) return false
    seen.add(identity)
    return true
  })
}

export interface PartRequest {
  part: RequestPart
  schema: TSchema
  original: unknown
  /** The compiled artifact key for this route and part, built once per route rather than per request. */
  artifactKey: string
  /** The value arrived as text (a query, a path parameter or a text body), so it is converted; the generated fast path does not convert. */
  textValues: boolean
}

export interface PartResult {
  value: unknown
  errors: FieldError[]
}

export interface PartChecker {
  check(request: PartRequest): PartResult
}

export class GenericPartChecker implements PartChecker {
  readonly settings: Settings
  readonly cache: ValidatorCache

  constructor(settings: Settings, cache: ValidatorCache) {
    this.settings = settings
    this.cache = cache
  }

  check(request: PartRequest): PartResult {
    return checkPart(request, this.settings, this.cache)
  }
}

export class FastPathPartChecker implements PartChecker {
  readonly inner: PartChecker
  readonly lookup: Pick<ArtifactLookup, 'prepare'>
  readonly settings: Settings
  readonly cache: ValidatorCache

  constructor(
    inner: PartChecker,
    lookup: Pick<ArtifactLookup, 'prepare'>,
    settings: Settings,
    cache: ValidatorCache
  ) {
    this.inner = inner
    this.lookup = lookup
    this.settings = settings
    this.cache = cache
  }

  check(request: PartRequest): PartResult {
    const fastPathEnabled = request.part === RequestPart.Body ? !request.textValues : this.settings.coerce
    if (fastPathEnabled) {
      const prepareFn = this.lookup.prepare(request.artifactKey)
      if (prepareFn !== undefined) {
        const fast = prepareFn(request.original)
        if (fast !== undefined && this.cache.get(request.schema).Check(fast)) {
          return { value: fast, errors: [] }
        }
      }
    }
    return this.inner.check(request)
  }
}

function checkPart(request: PartRequest, settings: Settings, cache: ValidatorCache): PartResult {
  const { part, schema, original } = request
  if (original === undefined) return { value: undefined, errors: [{ in: part, path: ROOT_PATH, message: ValidationMessage.required(part) }] }
  const validator = cache.get(schema)
  const shouldCoerce = settings.coerce && request.textValues
  const coerced = shouldCoerce ? validator.Convert(cloneData(original)) : original
  const errors = shouldCoerce ? nonCanonicalCoercions(original, coerced, part, ROOT_PATH) : []

  let value = coerced
  if (settings.unknownKeys !== UnknownKeys.Keep) {
    const cleaned = validator.Clean(cloneData(coerced))
    if (settings.unknownKeys === UnknownKeys.Reject) errors.push(...unknownKeyErrors(coerced, cleaned, part, ROOT_PATH))
    else value = cleaned
  }
  if (!validator.Check(value)) errors.push(...schemaViolations(part, validator.Errors(value)))
  return { value, errors }
}

const declaresInput = (meta: Readonly<RouteMeta>): boolean => REQUEST_PARTS.some((part) => meta[part] !== undefined)

// Each part is read only when the route declares a schema for it, so an undeclared query string is never parsed.
const PART_VALUE = {
  [RequestPart.Params]: (ctx: Ctx) => ctx.params,
  [RequestPart.Query]: (ctx: Ctx) => ctx.query,
  [RequestPart.Body]: (ctx: Ctx) => ctx.body
}

type PartKeys = Record<RequestPart, string>

function partKeysOf(method: string, pattern: string): PartKeys {
  const key = routeKey(method, pattern)
  return {
    [RequestPart.Params]: artifactKey(key, RequestPart.Params),
    [RequestPart.Query]: artifactKey(key, RequestPart.Query),
    [RequestPart.Body]: artifactKey(key, RequestPart.Body)
  }
}

// The keys depend only on the route, so they are built once and reused by every request to it.
function keysFor(cache: WeakMap<RouteMeta, PartKeys>, route: MatchedRoute): PartKeys {
  const cached = cache.get(route.meta)
  if (cached !== undefined) return cached
  const keys = partKeysOf(route.method, route.pattern)
  cache.set(route.meta, keys)
  return keys
}

function checkParts(
  ctx: Ctx, route: MatchedRoute, keys: PartKeys, checker: PartChecker
): { parsed: Partial<Record<RequestPart, unknown>>; errors: FieldError[] } {
  const parsed: Partial<Record<RequestPart, unknown>> = {}
  const errors: FieldError[] = []
  for (const part of REQUEST_PARTS) {
    const schema = route.meta[part]
    if (schema === undefined) continue
    if (!IsSchema(schema)) throw new TypeError(ValidationMessage.notASchema(part, routeKey(route.method, route.pattern)))
    const request: PartRequest = {
      part, schema, original: PART_VALUE[part](ctx), artifactKey: keys[part],
      textValues: part !== RequestPart.Body || ctx.bodyIsText
    }
    const result = checker.check(request)
    parsed[part] = result.value
    errors.push(...result.errors)
  }
  return { parsed, errors }
}

function refusal(errors: FieldError[], ctx: Ctx, settings: Settings): Reply {
  const error = new ValidationError(settings.status, withoutDuplicates(errors).slice(0, settings.maxErrors))
  const custom = settings.onInvalid?.(error, ctx)
  if (custom !== undefined) return custom
  throw error
}

function validating(settings: Settings, checker: PartChecker): Interceptor {
  const keysByRoute = new WeakMap<RouteMeta, PartKeys>()
  return async (ctx, next) => {
    const route = ctx.route
    if (route === undefined || !declaresInput(route.meta)) return next()
    const { parsed, errors } = checkParts(ctx, route, keysFor(keysByRoute, route), checker)
    if (errors.length > 0) return refusal(errors, ctx, settings)
    ctx.setParsed(parsed)
    return next()
  }
}

/**
 * Checks a route's declared `params`, `query` and `body` against their schemas, converts text values, and hands the
 * handler the checked values. A refused request is answered with a `ValidationError` (422 by default).
 */
export const Validation: Plugin<ValidationConfig | void> = {
  name: PLUGIN_NAME,
  install(app, config) {
    const settings = resolvedSettings(config)
    const cache = new ValidatorCache()
    app.provide(Capability.Validation)
    app.declareError({ status: settings.status, appliesTo: (route) => declaresInput(route.meta) })
    const checker: PartChecker = new FastPathPartChecker(new GenericPartChecker(settings, cache), app.artifacts, settings, cache)
    app.intercept(Phase.Validation, validating(settings, checker))
  }
}
