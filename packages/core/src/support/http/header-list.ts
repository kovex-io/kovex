/** Separator between the members of a list-valued header, as in `Vary: Origin, Accept-Encoding`. */
export const HEADER_LIST_SEPARATOR = ', '

import { HttpHeader, type ResponseHeaderValue } from './http-header.ts'

/** Separates the items of a comma-separated header. */
export const LIST_ITEM_SEPARATOR = ','
const VARY_ANY = '*'

/** True when a comma-separated header lists `token` as a whole item, ignoring case. */
export function hasListToken(list: string, token: string): boolean {
  const wanted = token.toLowerCase()
  return list.split(LIST_ITEM_SEPARATOR).some((item) => item.trim().toLowerCase() === wanted)
}

/** The `Vary` value of a header map as one string, a list joined; empty when the map has none. */
export function varyValueOf(headers: Readonly<Record<string, ResponseHeaderValue>>): string {
  const value = headers[HttpHeader.Vary]
  if (value === undefined) return ''
  return typeof value === 'object' ? value.join(HEADER_LIST_SEPARATOR) : String(value)
}

/** Adds `token` to a `Vary` value once. `Vary: *` already covers every field, so it is returned unchanged. */
export function appendVaryToken(existing: string, token: string): string {
  if (existing.trim() === '') return token
  if (hasListToken(existing, VARY_ANY) || hasListToken(existing, token)) return existing
  return `${existing}${HEADER_LIST_SEPARATOR}${token}`
}
