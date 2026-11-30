import { CharCode } from '../text/char-code.ts'
import type { JsonValue } from '../logging/log-format.ts'
import { UNICODE_ESCAPE_PREFIX } from '../text/text.ts'

/** The key that sets the prototype when assigned on a plain object. */
export const PROTO_KEY = '__proto__'
const CONSTRUCTOR_KEY = 'constructor'
const PROTOTYPE_KEY = 'prototype'
// A key can be spelled with \u escapes, so text that has one is checked as well.
const MARKERS: readonly string[] = [PROTO_KEY, CONSTRUCTOR_KEY, UNICODE_ESCAPE_PREFIX]
const POLLUTION_KEYS: ReadonlySet<string> = new Set([PROTO_KEY, CONSTRUCTOR_KEY, PROTOTYPE_KEY])

/** True for the keys used for prototype pollution, for parsers that build an object from client-chosen names. */
export function isPollutionKey(key: string): boolean {
  return POLLUTION_KEYS.has(key)
}

const MAX_JSON_DEPTH = 64

export const JsonDefaults = {
  maxDepth: MAX_JSON_DEPTH
} as const

export const SafeJsonMessage = {
  forbiddenKey: (key: string): string => `Forbidden key in JSON body: ${key}`,
  tooDeep: `JSON body is nested deeper than ${JsonDefaults.maxDepth} levels`
} as const

const isOpener = (code: number): boolean => code === CharCode.OpenBrace || code === CharCode.OpenBracket
const isCloser = (code: number): boolean => code === CharCode.CloseBrace || code === CharCode.CloseBracket

// Reads the text, not the parsed value, so a body nested past the limit is refused before anything walks or copies it.
function assertShallow(text: string): void {
  if (text.length <= JsonDefaults.maxDepth) return
  let depth = 0
  let inString = false
  for (let at = 0; at < text.length; at++) {
    const code = text.charCodeAt(at)
    if (inString) {
      if (code === CharCode.Backslash) at++
      else inString = code !== CharCode.DoubleQuote
    } else if (code === CharCode.DoubleQuote) inString = true
    else if (isOpener(code) && ++depth > JsonDefaults.maxDepth) throw new SyntaxError(SafeJsonMessage.tooDeep)
    else if (isCloser(code)) depth--
  }
}

type JsonObject = { readonly [key: string]: JsonValue }
type JsonContainer = JsonObject | readonly JsonValue[]

function isContainer(value: JsonValue | undefined): value is JsonContainer {
  return typeof value === 'object' && value !== null
}

function assertSafeKeys(object: JsonObject): void {
  if (Object.hasOwn(object, PROTO_KEY)) throw new SyntaxError(SafeJsonMessage.forbiddenKey(PROTO_KEY))
  const constructorValue = Object.hasOwn(object, CONSTRUCTOR_KEY) ? object[CONSTRUCTOR_KEY] : undefined
  if (isContainer(constructorValue) && Object.hasOwn(constructorValue, PROTOTYPE_KEY)) throw new SyntaxError(SafeJsonMessage.forbiddenKey(`${CONSTRUCTOR_KEY}.${PROTOTYPE_KEY}`))
}

const isList = (value: JsonContainer): value is readonly JsonValue[] => Array.isArray(value)

// An explicit stack instead of recursion: a body nested as deeply as JSON.parse allows must not overflow the call stack.
function assertNoForbiddenKeys(root: JsonValue): void {
  const pending: JsonValue[] = [root]
  while (pending.length > 0) {
    const value = pending.pop()
    if (!isContainer(value)) continue
    if (!isList(value)) assertSafeKeys(value)
    // Not push(...children): a spread of a very long array exceeds the argument limit.
    for (const child of Object.values(value)) pending.push(child)
  }
}

/**
 * `JSON.parse` that refuses the keys used for prototype pollution: `__proto__`, and `constructor` holding an object
 * with `prototype`, and bodies nested deeper than `JsonDefaults.maxDepth`. A reviver would run for every key of every body, so the parsed value is walked only when the text
 * could contain such a key.
 */
export function parseJsonSafely(text: string): JsonValue {
  assertShallow(text)
  const value: JsonValue = JSON.parse(text)
  if (MARKERS.some((marker) => text.includes(marker))) assertNoForbiddenKeys(value)
  return value
}
