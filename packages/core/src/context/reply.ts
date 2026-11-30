import type { ReplyBody, ResponseHeaders } from '../http/transport.ts'
import { lowerCaseHeaders } from '../http/response-headers.ts'
import { HttpStatus } from '../support/http/status.ts'
import { HttpHeader } from '../support/http/http-header.ts'
import { ContentType } from '../support/http/media-type.ts'

export type { ReplyBody }

/** A Reply built by `ctx.reply` belongs to its request: it is not kept or returned to another one. A shared Reply, such as a module constant, is copied for each request. */
export class Reply {
  status: number
  /**
   * Header names are stored lower-case and plugins compare them case-sensitively. A Reply the handler built itself
   * (`ctx.json`, `ctx.reply`) keeps a name it is then given, in the case it was given, until the transport writes it;
   * then every name is lower-cased and one value per name is written, the later one winning. Any other Reply a handler
   * returns is copied with its names lower-cased.
   */
  headers: ResponseHeaders
  body: ReplyBody

  constructor(status: number, headers: ResponseHeaders, body: ReplyBody) {
    this.status = status
    this.headers = headers
    this.body = body
  }
}

/** A Reply with its own headers object, so changes to it never reach the Reply it was copied from. */
export function copyReply(reply: Reply): Reply {
  return new Reply(reply.status, lowerCaseHeaders(reply.headers), reply.body)
}

/** Adds a value to a reply header without losing the ones it has: a first value stays a plain string, a later one makes a list. */
export function appendHeader(reply: Reply, name: string, value: string): void {
  const present = reply.headers[name]
  if (present === undefined) reply.headers[name] = value
  else reply.headers[name] = [...(typeof present === 'object' ? present : [String(present)]), value]
}

/**
 * Strategy for turning a handler's return value into a Reply. Return `undefined` to decline,
 * so the next converter in the list gets a chance (chain of responsibility).
 * A converter builds a new Reply each time it is called, never a shared one.
 */
export type ReplyConverter = (value: unknown) => Reply | undefined

const textReply: ReplyConverter = (v) =>
  typeof v === 'string' ? new Reply(HttpStatus.OK, { [HttpHeader.ContentType]: ContentType.Text }, v) : undefined

const bytesReply: ReplyConverter = (v) => {
  if (Buffer.isBuffer(v)) return new Reply(HttpStatus.OK, { [HttpHeader.ContentType]: ContentType.OctetStream }, v)
  if (v instanceof Uint8Array) {
    return new Reply(HttpStatus.OK, { [HttpHeader.ContentType]: ContentType.OctetStream }, Buffer.from(v.buffer, v.byteOffset, v.byteLength))
  }
  return undefined
}

/** Catch-all: anything else is JSON. Throws if the value cannot be serialized. */
const jsonReply: ReplyConverter = (v) =>
  new Reply(HttpStatus.OK, { [HttpHeader.ContentType]: ContentType.Json }, JSON.stringify(v))

/** What `ctx.json` converts with: the body is JSON whatever its type, a string and null included. */
export const jsonReplyConverters: readonly ReplyConverter[] = [jsonReply]

export const defaultReplyConverters: readonly ReplyConverter[] = [
  (v) => (v === undefined || v === null ? new Reply(HttpStatus.NoContent, {}, null) : undefined),
  textReply,
  bytesReply,
  jsonReply
]

const ReplyMessage = {
  NoConverter: 'No reply converter accepted the value',
  ConverterNotAReply: 'A reply converter must return a Reply or undefined'
} as const

/**
 * Convert whatever a handler returned into a Reply using the first converter that accepts it.
 * A value that already is a Reply is returned as is and never reaches the converters, so a broad
 * custom converter cannot swallow replies built by `ctx.reply()` or interceptors.
 */
export function toReply(value: unknown, converters: readonly ReplyConverter[] = defaultReplyConverters): Reply {
  if (value instanceof Reply) return value
  for (const convert of converters) {
    const reply = convert(value)
    if (reply === undefined) continue
    if (reply instanceof Reply) return reply
    throw new TypeError(ReplyMessage.ConverterNotAReply)
  }
  throw new Error(ReplyMessage.NoConverter)
}
