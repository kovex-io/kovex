import type { RawRequest, Responder, ResponseHeaders } from '../../src/http/transport.ts'
import { HttpMinorVersion } from '../../src/http/protocol.ts'

export interface RawRequestInput {
  method: string
  target: string
  headers?: Record<string, string>
  remoteAddress?: string
}

// A request as the transport parses it, with the fields a handler reads; nothing is cast.
export function rawRequest(input: RawRequestInput): RawRequest {
  return {
    method: input.method,
    target: input.target,
    version: HttpMinorVersion.Http11,
    headers: input.headers ?? {},
    keepAlive: true,
    expectContinue: false,
    hasBody: false,
    body: Buffer.alloc(0),
    remoteAddress: input.remoteAddress
  }
}

// A responder that keeps what was sent, so a test can read the status, headers and body the handler produced.
export class RecordingResponder implements Responder {
  status = 0
  headers: ResponseHeaders = {}
  body: Buffer | string | null = null
  sent = false

  send(status: number, headers: ResponseHeaders = {}, body: Buffer | string | null = null): number {
    if (this.sent) return 0
    this.sent = true
    this.status = status
    this.headers = headers
    this.body = body
    return status
  }
}
