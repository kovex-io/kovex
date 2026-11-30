import type { QueryParams } from '../routing/spec.ts'
import { appendFormValue, decodeUrlencoded, plusAsSpace, urlencodedPairs } from '../support/http/urlencoded.ts'

export type Query = QueryParams

/** Parse a raw query string into a null-prototype map; repeated keys become arrays. */
export function parseQuery(raw: string): Query {
  const out: Query = Object.create(null)
  for (const { name, value } of urlencodedPairs(raw)) {
    // a malformed escape stays literal, and a '+' is still a space
    appendFormValue(out, decodeUrlencoded(name) ?? plusAsSpace(name), decodeUrlencoded(value) ?? plusAsSpace(value))
  }
  return out
}
