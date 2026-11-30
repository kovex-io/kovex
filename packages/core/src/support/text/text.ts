import { Radix } from './units.ts'

export const LINE_FEED = '\n'
export const UNICODE_ESCAPE_PREFIX = '\\u'
const HEX_PAD = '0'
const UNICODE_WIDTH = 4

/** The `\uXXXX` escape of one UTF-16 code unit. */
export function unicodeEscape(character: string): string {
  return UNICODE_ESCAPE_PREFIX + character.charCodeAt(0).toString(Radix.Hex).padStart(UNICODE_WIDTH, HEX_PAD)
}
