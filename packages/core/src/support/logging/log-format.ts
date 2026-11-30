import type { EmittingLevel, Fields } from './logger.ts'
import { LogField } from './log-event.ts'
import { paint, Tone } from './ansi.ts'
import type { Runtime } from '../runtime/runtime.ts'
import { LINE_FEED, unicodeEscape } from '../text/text.ts'

export const FORMAT_ENV = 'KOVEX_LOG_FORMAT'
export const JSON_FORMAT = 'json'
export const PRETTY_FORMAT = 'pretty'
export const NO_COLOR_ENV = 'NO_COLOR'
export const FORCE_COLOR_ENV = 'FORCE_COLOR'
export const FORCED_OFF = '0'

const CLOCK_TIME_LENGTH = 8
const MILLISECOND_DIGITS = 3
const STACK_INDENT = '    '
const NEEDS_QUOTING = /\s|=/
const ErrorField = { Name: 'name', Message: 'message', Stack: 'stack' } as const
const CIRCULAR_MARKER = '[Circular]'
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]/g
const NAMED_ESCAPES: Readonly<Record<string, string>> = { '\n': '\\n', '\r': '\\r', '\t': '\\t' }
const RESERVED_KEYS = new Set<string>(Object.values(LogField))


const LEVEL_TAGS: Record<EmittingLevel, { label: string; tone: number }> = {
  debug: { label: 'DEBUG', tone: Tone.Gray },
  info: { label: 'INFO', tone: Tone.Green },
  warn: { label: 'WARN', tone: Tone.Yellow },
  error: { label: 'ERROR', tone: Tone.Red }
}


export function isEmittingLevel(value: unknown): value is EmittingLevel {
  return typeof value === 'string' && Object.hasOwn(LEVEL_TAGS, value)
}

export function formatTag(level: EmittingLevel, color: boolean): string {
  const tag = LEVEL_TAGS[level]
  return paint(`[${tag.label}]`, tag.tone, color)
}

// Local wall-clock time with milliseconds, HH:MM:SS.mmm, for every line Kovex prints.
export function formatClock(epochMs: number): string {
  const date = new Date(epochMs)
  return date.toTimeString().slice(0, CLOCK_TIME_LENGTH) + '.' + String(date.getMilliseconds()).padStart(MILLISECOND_DIGITS, '0')
}

// Colour is on for a terminal, and FORCE_COLOR asks for it from a child whose stdout is a pipe.
export function colorEnabled(stream: { readonly isTTY?: boolean }, env: Runtime['env']): boolean {
  if (env[NO_COLOR_ENV] !== undefined) return false
  const forced = env[FORCE_COLOR_ENV]
  if (forced !== undefined) return forced !== FORCED_OFF
  return stream.isTTY === true
}

export function defaultColor(runtime: Runtime): boolean {
  return colorEnabled(runtime.stdout, runtime.env)
}

export function defaultFormat(runtime: Runtime): typeof PRETTY_FORMAT | typeof JSON_FORMAT {
  return runtime.env[FORMAT_ENV] === JSON_FORMAT ? JSON_FORMAT : PRETTY_FORMAT
}

/** A value JSON can hold. Log fields are copied into it by walking them, so no serializer replacer returns an unknown. */
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue }

// The objects on the path from the root to the value being written. Only a value found on its own path is a cycle,
// so a reference used twice is printed in full both times.
type Ancestors = Set<unknown>

// The one serialiser for values: the JSON format and the pretty format both use it. A value that has a toJSON method
// (Date, URL, Buffer) is written as that method says, as JSON.stringify does.
export function toJsonValue(value: unknown, ancestors: Ancestors = new Set()): JsonValue | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'bigint') return value.toString()
  if (typeof value !== 'object') return undefined
  if (value instanceof Error) return errorJson(value)
  if (ancestors.has(value)) return CIRCULAR_MARKER
  ancestors.add(value)
  try {
    if ('toJSON' in value && typeof value.toJSON === 'function') return toJsonValue(value.toJSON(), ancestors)
    if (Array.isArray(value)) return value.map((item) => toJsonValue(item, ancestors) ?? null)
    return Object.fromEntries(Object.entries(value).flatMap(([key, item]): Array<[string, JsonValue]> => {
      const json = toJsonValue(item, ancestors)
      return json === undefined ? [] : [[key, json]]
    }))
  } finally {
    ancestors.delete(value)
  }
}

function errorJson(error: Error): JsonValue {
  const fields: Array<[string, JsonValue]> = [[ErrorField.Name, error.name], [ErrorField.Message, error.message]]
  if (error.stack !== undefined) fields.push([ErrorField.Stack, error.stack])
  return Object.fromEntries(fields)
}

export function jsonLine(record: Fields): string {
  return JSON.stringify(toJsonValue(record))
}

// Control characters would start a new line or hide text, so they are written as escapes.
function escapeControl(text: string): string {
  return text.replace(CONTROL_CHARACTERS, (character) => NAMED_ESCAPES[character] ?? unicodeEscape(character))
}

function describeValue(value: unknown): string {
  if (typeof value === 'string') return escapeControl(NEEDS_QUOTING.test(value) ? JSON.stringify(value) : value)
  if (typeof value === 'object' && value !== null) return escapeControl(JSON.stringify(toJsonValue(value)))
  return escapeControl(String(value))
}

interface ErrorLike {
  readonly name: string
  readonly message: string
}

// Checked by type before any field is read: a value that only looks like an error must not throw or drop the line.
function isErrorLike(value: unknown): value is ErrorLike {
  if (typeof value !== 'object' || value === null) return false
  return ErrorField.Name in value && typeof value[ErrorField.Name] === 'string' &&
    ErrorField.Message in value && typeof value[ErrorField.Message] === 'string'
}

function stackOf(value: unknown): string | undefined {
  if (typeof value !== 'object' || value === null || !(ErrorField.Stack in value)) return undefined
  const stack = value[ErrorField.Stack]
  return typeof stack === 'string' ? stack : undefined
}

function stackLines(stack: string | undefined, color: boolean): string {
  if (stack === undefined) return ''
  return stack
    .split(LINE_FEED)
    .slice(1)
    .map((line) => `${LINE_FEED}${STACK_INDENT}${paint(escapeControl(line.trim()), Tone.Gray, color)}`)
    .join('')
}

// An error field reads as `name: message`, with its stack indented beneath the line.
function describeField(key: string, value: unknown, color: boolean): string {
  if (isErrorLike(value)) {
    return `${key}=${escapeControl(value.name)}: ${escapeControl(value.message)}${stackLines(stackOf(value), color)}`
  }
  return `${escapeControl(key)}=${describeValue(value)}`
}

// A level this module does not know still prints, tagged with its raw name, rather than dropping the line.
function levelTag(level: unknown, color: boolean): string {
  if (isEmittingLevel(level)) return formatTag(level, color)
  return paint(`[${escapeControl(String(level))}]`, Tone.Gray, color)
}

export function formatPretty(record: Fields, color: boolean): string {
  const clock = paint(formatClock(Number(record[LogField.Time])), Tone.Gray, color)
  const message = escapeControl(String(record[LogField.Message]))
  const fields = Object.keys(record)
    .filter((key) => !RESERVED_KEYS.has(key))
    .map((key) => ` ${describeField(key, record[key], color)}`)
    .join('')
  return `${clock} ${levelTag(record[LogField.Level], color)} ${message}${fields}`
}
