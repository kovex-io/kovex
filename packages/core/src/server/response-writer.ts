import { Readable } from 'node:stream'
import { Encoding } from '../support/text/encoding.ts'
import { forbidsBody } from '../support/http/status.ts'
import { buildHead } from './response.ts'
import type { ReplyBody, ResponseHeaders } from '../http/transport.ts'

export interface WritableSocket {
  readonly destroyed: boolean
  readonly writableEnded: boolean
  write(data: string | Uint8Array, encoding?: BufferEncoding): boolean
  cork(): void
  uncork(): void
}

export interface ResponseToWrite {
  status: number
  headers?: ResponseHeaders | undefined
  body: ReplyBody
  keepAlive: boolean
  http10: boolean
  isHead: boolean
  /** The `Date` header value, from the server's `createHttpDate`. */
  date: string
}

/** Thrown for a streamed body: only the node transport can pipe one. */
export class StreamingNotSupportedError extends Error {
  constructor() {
    super('A streamed reply body cannot be sent by the opt-in own HTTP server; use the default transport (NodeHttpTransport)')
    this.name = 'StreamingNotSupportedError'
  }
}

const toBuffer = (body: Exclude<ReplyBody, Readable>): Buffer | null =>
  typeof body === 'string' ? Buffer.from(body) : body

function bufferedBody(body: ReplyBody): Buffer | null {
  if (!(body instanceof Readable)) return toBuffer(body)
  body.destroy()
  throw new StreamingNotSupportedError()
}

export function writeResponse(socket: WritableSocket, response: ResponseToWrite): void {
  const bodyForbidden = forbidsBody(response.status)
  const payload = bufferedBody(response.body)
  const bodyLength = bodyForbidden ? null : (payload?.length ?? 0)
  const head = buildHead(response.status, response.headers, bodyLength, response.keepAlive, response.http10, response.date)
  if (socket.destroyed || socket.writableEnded) return

  const sendsBody = payload !== null && payload.length > 0 && !bodyForbidden && !response.isHead
  if (!sendsBody) {
    socket.write(head, Encoding.Latin1)
    return
  }
  // One write, one allocation: the head is encoded straight into the buffer that holds the body.
  const wire = Buffer.allocUnsafe(head.length + payload.length)
  wire.write(head, 0, Encoding.Latin1)
  payload.copy(wire, head.length)
  socket.write(wire)
}
