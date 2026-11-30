/**
 * Where `Ctx.setTrace` also exposes a request's trace context, as `ctx.state.trace`. The trace is read by an
 * interceptor in phase `setup`, so only interceptors that run after it in that phase (installed later) see it.
 */
export const TraceStateKey = 'trace'

/** The log field a request's trace id is written under. */
export const TraceLogField = 'traceId'

/** A W3C Trace Context `traceparent`, split into its parts. */
export interface TraceContext {
  readonly traceparent: string
  readonly traceId: string
  readonly parentId: string
  readonly flags: string
}

const FIELD_SEPARATOR = '-'
const FIELD_COUNT = 4
const VERSION_LENGTH = 2
const TRACE_ID_LENGTH = 32
const PARENT_ID_LENGTH = 16
const FLAGS_LENGTH = 2
const UNSUPPORTED_VERSION = 'ff'
const LOWER_HEX = /^[0-9a-f]+$/
const ZERO = '0'

const isHexOfLength = (value: string, length: number): boolean => value.length === length && LOWER_HEX.test(value)
const isAllZero = (value: string): boolean => value.replaceAll(ZERO, '') === ''

/** Reads a `traceparent` header. Returns undefined for anything that is not a valid version 00 value. */
export function parseTraceparent(header: string | undefined): TraceContext | undefined {
  if (header === undefined) return undefined
  const fields = header.split(FIELD_SEPARATOR)
  if (fields.length !== FIELD_COUNT) return undefined
  const [version = '', traceId = '', parentId = '', flags = ''] = fields
  const wellFormed = isHexOfLength(version, VERSION_LENGTH) && isHexOfLength(traceId, TRACE_ID_LENGTH) &&
    isHexOfLength(parentId, PARENT_ID_LENGTH) && isHexOfLength(flags, FLAGS_LENGTH)
  if (!wellFormed || version === UNSUPPORTED_VERSION || isAllZero(traceId) || isAllZero(parentId)) return undefined
  return { traceparent: header, traceId, parentId, flags }
}
