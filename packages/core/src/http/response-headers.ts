import { HttpHeader } from '../support/http/http-header.ts'
import { PROTO_KEY } from '../support/schema/safe-json.ts'
import { HTTP_TOKEN_PATTERN } from './protocol.ts'
import type { ResponseHeaders } from './transport.ts'

/** Reply headers as a writer takes them: one lower-case name per field, and lists the writer may own. */
export type OutgoingHeaders = Record<string, string | number | string[]>

export const ResponseHeaderMessage = {
  unsafeHeader: (name: string): string => `Unsafe response header: ${JSON.stringify(name)}`
} as const

/** The transport states the framing of a reply, so the handler's own claims about it, in any case, are dropped. */
export const FRAMING_HEADERS: ReadonlySet<string> = new Set([HttpHeader.ContentLength, HttpHeader.TransferEncoding])

const NO_NAMES: ReadonlySet<string> = new Set()

/** Throws unless `name` is an HTTP token. Every writer checks the names it writes; `node:http` does so itself. */
export function assertHeaderName(name: string): void {
  if (!HTTP_TOKEN_PATTERN.test(name)) throw new Error(ResponseHeaderMessage.unsafeHeader(name))
}

// Assigning `__proto__` on a plain object sets its prototype, so that one name is defined as an own key. A plain copy is
// kept because a prototype-less object is slower for every reply.
function setOwn(copy: OutgoingHeaders, name: string, value: OutgoingHeaders[string]): void {
  if (name === PROTO_KEY) Object.defineProperty(copy, name, { value, enumerable: true, writable: true, configurable: true })
  else copy[name] = value
}

/**
 * The headers with every name lower-cased and every list copied, so a later name in another case replaces an earlier one.
 * A name in `omitted` is left out, and only the source's own keys are read. `node:http` takes a list as a mutable array.
 * A name that lower-casing changes is checked first, as the writer cannot see it: the Kelvin sign is not a token
 * character but lower-cases to the ASCII `k`. A name it leaves alone is written as given, and the writer checks it,
 * except the empty name, which `node:http` skips without a word once a header is already set (a draining server).
 */
export function lowerCaseHeaders(headers: ResponseHeaders | undefined, omitted: ReadonlySet<string> = NO_NAMES): OutgoingHeaders {
  const copy: OutgoingHeaders = {}
  for (const name in headers) {
    if (!Object.hasOwn(headers, name)) continue
    const value = headers[name]
    const lowerName = name.toLowerCase()
    if (lowerName !== name || name.length === 0) assertHeaderName(name)
    if (value !== undefined && !omitted.has(lowerName)) setOwn(copy, lowerName, typeof value === 'object' ? [...value] : value)
  }
  return copy
}

/** One copy of the headers without the framing ones. `node:http` writes a name given in two cases twice, so names are lower-cased. */
export function withoutFraming(headers: ResponseHeaders | undefined): OutgoingHeaders {
  return lowerCaseHeaders(headers, FRAMING_HEADERS)
}
