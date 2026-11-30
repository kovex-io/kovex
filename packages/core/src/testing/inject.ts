import { Readable } from 'node:stream'
import type { RawHandler, RawRequest, ReplyBody, Responder, ResponseHeaders } from '../http/transport.ts'
import { HttpMinorVersion } from '../http/protocol.ts'
import { assertHeaderName, lowerCaseHeaders } from '../http/response-headers.ts'
import { Encoding } from '../support/text/encoding.ts'
import { HttpHeader } from '../support/http/http-header.ts'
import { HttpMethod } from '../support/http/http-method.ts'
import { ContentType } from '../support/http/media-type.ts'
import type { JsonValue } from '../support/logging/log-format.ts'
import { parseJsonSafely } from '../support/schema/safe-json.ts'
import { forbidsBody } from '../support/http/status.ts'

const InjectDefaults = {
  method: HttpMethod.GET,
  host: 'localhost',
  remoteAddress: '127.0.0.1'
} as const

export const InjectMessage = {
  NoReply: 'The handler settled without sending a reply'
} as const

/** Anything `inject` can send a request to: a `Kovex` app. */
export interface Injectable { handler(): RawHandler }

/** The request `inject` sends. */
export interface InjectRequest {
  /** Default `GET`. */
  method?: string
  /** The request target, with its query string. */
  path: string
  headers?: Readonly<Record<string, string>>
  /** Text and bytes are sent as they are; an object or array is sent as JSON with its content type. */
  body?: string | Buffer | Readonly<Record<string, unknown>> | readonly unknown[]
  /** Default `127.0.0.1`. */
  remoteAddress?: string
}

/** The reply `inject` received, with lower-case header names and the whole body. */
export interface InjectResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string | readonly string[]>>
  readonly body: Buffer
  text(): string
  json(): JsonValue
}

class CollectedResponse implements InjectResponse {
  readonly status: number
  readonly headers: Readonly<Record<string, string | readonly string[]>>
  readonly body: Buffer

  constructor(status: number, headers: Readonly<Record<string, string | readonly string[]>>, body: Buffer) {
    this.status = status
    this.headers = headers
    this.body = body
  }

  text(): string {
    return this.body.toString(Encoding.Utf8)
  }

  json(): JsonValue {
    return parseJsonSafely(this.text())
  }
}

function plainHeaders(headers: ResponseHeaders): Record<string, string | readonly string[]> {
  return Object.fromEntries(Object.entries(lowerCaseHeaders(headers)).map(([name, value]) => {
    assertHeaderName(name)
    return [name, typeof value === 'number' ? String(value) : value]
  }))
}

async function collect(body: ReplyBody): Promise<Buffer> {
  if (body === null) return Buffer.alloc(0)
  if (!(body instanceof Readable)) return Buffer.from(body)
  const chunks: Buffer[] = []
  for await (const chunk of body) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

class InjectResponder implements Responder {
  readonly #outcome = Promise.withResolvers<InjectResponse>()
  readonly #isHead: boolean
  #sent = false

  constructor(method: string) {
    this.#isHead = method === HttpMethod.HEAD
  }

  get sent(): boolean { return this.#sent }

  send(status: number, headers: ResponseHeaders = {}, body: ReplyBody = null): number {
    if (this.#sent) return 0
    this.#sent = true
    const bodyless = this.#isHead || forbidsBody(status)
    if (bodyless && body instanceof Readable) body.destroy()
    collect(bodyless ? null : body).then((bytes) => new CollectedResponse(status, plainHeaders(headers), bytes)).then(this.#outcome.resolve, this.#outcome.reject)
    return status
  }

  response(): Promise<InjectResponse> {
    if (!this.#sent) this.#outcome.reject(new Error(InjectMessage.NoReply))
    return this.#outcome.promise
  }
}

function encodedBody(body: InjectRequest['body']): { bytes: Buffer; json: boolean } {
  if (body === undefined) return { bytes: Buffer.alloc(0), json: false }
  if (typeof body === 'string' || Buffer.isBuffer(body)) return { bytes: Buffer.from(body), json: false }
  return { bytes: Buffer.from(JSON.stringify(body)), json: true }
}

function rawRequestFrom(request: InjectRequest): RawRequest {
  const { bytes, json } = encodedBody(request.body)
  const headers: Record<string, string> = Object.create(null)
  headers[HttpHeader.Host] = InjectDefaults.host
  if (json) headers[HttpHeader.ContentType] = ContentType.Json
  for (const [name, value] of Object.entries(request.headers ?? {})) headers[name.toLowerCase()] = value
  if (bytes.length > 0) headers[HttpHeader.ContentLength] = String(bytes.length)
  return {
    method: request.method ?? InjectDefaults.method,
    target: request.path,
    version: HttpMinorVersion.Http11,
    headers,
    keepAlive: false,
    expectContinue: false,
    hasBody: bytes.length > 0,
    body: bytes,
    remoteAddress: request.remoteAddress ?? InjectDefaults.remoteAddress
  }
}

/**
 * Answers a request through the app's handler without opening a socket. It applies no transport limits: no body limit and no timeouts.
 */
export async function inject(app: Injectable, request: InjectRequest): Promise<InjectResponse> {
  const raw = rawRequestFrom(request)
  const responder = new InjectResponder(raw.method)
  await app.handler()(raw, responder)
  return responder.response()
}
