import { SPACE } from '../text/char-code.ts'
import { NOT_FOUND } from '../text/index-of.ts'

export const UrlencodedSyntax = {
  PairSeparator: '&',
  NameValueSeparator: '=',
  PlusEscape: '+',
  PercentEscape: '%'
} as const

const PLUS_ESCAPES = /\+/g

/** Decoded fields: one value is text, a repeated name is a list in order. */
export type UrlencodedFields = Record<string, string | string[]>

export interface UrlencodedPair {
  readonly name: string
  readonly value: string
}

/**
 * The non-empty `name=value` pairs of a urlencoded text, undecoded, one at a time. A pair without `=` has the value ''.
 * Linear in the text: the next `=` is searched for again only once the scan has passed it.
 */
export function* urlencodedPairs(text: string): Generator<UrlencodedPair> {
  let start = 0
  let separator = text.indexOf(UrlencodedSyntax.NameValueSeparator)
  while (start <= text.length) {
    const found = text.indexOf(UrlencodedSyntax.PairSeparator, start)
    const end = found === NOT_FOUND ? text.length : found
    if (separator !== NOT_FOUND && separator < start) {
      separator = text.indexOf(UrlencodedSyntax.NameValueSeparator, start)
    }
    if (end > start) {
      const inPair = separator !== NOT_FOUND && separator < end
      yield inPair
        ? { name: text.slice(start, separator), value: text.slice(separator + 1, end) }
        : { name: text.slice(start, end), value: '' }
    }
    start = end + 1
  }
}

/** The text with every `+` turned into a space. */
export function plusAsSpace(text: string): string {
  return text.indexOf(UrlencodedSyntax.PlusEscape) === NOT_FOUND ? text : text.replace(PLUS_ESCAPES, SPACE)
}

/** Percent-decodes one name or value, `+` being a space. `undefined` when the text is not valid percent-encoding. */
export function decodeUrlencoded(text: string): string | undefined {
  const spaced = plusAsSpace(text)
  if (spaced.indexOf(UrlencodedSyntax.PercentEscape) === NOT_FOUND) return spaced
  try {
    return decodeURIComponent(spaced)
  } catch {
    return undefined
  }
}

/** Adds a value under a name: the first is kept as it is, a repeat makes a list in order. */
export function appendFormValue<V>(fields: Record<string, V | V[]>, name: string, value: V): void {
  const previous = fields[name]
  if (previous === undefined) fields[name] = value
  else if (Array.isArray(previous)) previous.push(value)
  else fields[name] = [previous, value]
}
