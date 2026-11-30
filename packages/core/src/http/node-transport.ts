import http from 'node:http'
import { pipeline, Readable } from 'node:stream'
import type { AddressInfo, Socket } from 'node:net'
import { connectionCheckIntervalMs, ParserDefaults, ServerDefaults } from './defaults.ts'
import { HEADER_LIST_SEPARATOR, HttpMinorVersion, ServerEvent, SocketEvent, type MinorVersion } from './protocol.ts'
import { reportTo, requestIdOf, withRequestId, type ErrorSink } from './error-sink.ts'
import type { BodyLimitFor, RawHandler, ReplyBody, RawRequest, Responder, ResponseHeaders, Transport } from './transport.ts'
import { HttpStatus, forbidsBody, reasonPhrase } from '../support/http/status.ts'
import { HttpHeader, HeaderValue } from '../support/http/http-header.ts'
import { ContentType } from '../support/http/media-type.ts'
import { HttpMethod } from '../support/http/http-method.ts'
import { discardRefusedBody } from './discard-refused-body.ts'
import { BodyBuffer, EMPTY_BODY } from './body-buffer.ts'
import { lowerCaseHeaders, withoutFraming } from './response-headers.ts'
import { isThenable } from '../support/text/thenable.ts'
import { toError } from '../support/errors/errors.ts'

/** Limits and timeouts of the default transport. A timeout of 0 disables it. */
export interface NodeTransportOptions {
  /** Time allowed to receive a full header section. Default 10 s. */
  headersTimeoutMs?: number
  /** Time allowed to receive a full request, head and body. Default 30 s. */
  requestTimeoutMs?: number
  /** Idle time allowed between requests on a keep-alive connection. Default 5 s. */
  keepAliveTimeoutMs?: number
  /** Requests served per connection before it is closed. Default 0: no limit. */
  maxRequestsPerSocket?: number
  /** Largest header section, in bytes. Default 16 KiB. */
  maxHeaderBytes?: number
  /** Most header fields in one request. Default 100. */
  maxHeaders?: number
  /** Largest body accepted. Default 1 MiB. `node:http` does not enforce one, so the transport does. */
  maxBodyBytes?: number
  /** A route's own body limit for a request; it replaces `maxBodyBytes` where it answers a number. */
  bodyLimitFor?: BodyLimitFor
  /** Called with an error a handler threw or a reply that could not be sent. */
  onError?: (err: unknown) => void
}

/** Every option name the default transport honours; `Kovex` derives what `server` may carry from these two lists. */
export const NODE_TRANSPORT_SETTINGS = [
  'headersTimeoutMs', 'requestTimeoutMs', 'keepAliveTimeoutMs', 'maxRequestsPerSocket', 'onError'
] as const satisfies readonly (keyof NodeTransportOptions)[]
export const NODE_TRANSPORT_LIMITS = ['maxHeaderBytes', 'maxHeaders', 'maxBodyBytes'] as const satisfies readonly (keyof NodeTransportOptions)[]

const CONNECTION_TOKEN_SEPARATOR = ','
const NodeTransportMessage = {
  AddressUnavailable: 'the server has no TCP address',
  invalidLimit: (name: string, value: number): string => `NodeHttpTransport: ${name} must be a positive safe integer, got ${String(value)}`
} as const
const TEXT_PLAIN = { [HttpHeader.ContentType]: ContentType.Text }
const REFUSAL_HEADERS = { ...TEXT_PLAIN, [HttpHeader.Connection]: HeaderValue.Close }
const RAW_FIELD_STRIDE = 2
const SUPPORTED_MAJOR_VERSION = 1

// Header values from `node:http` are strings, or arrays for repeated fields; a list is joined the same way the parser joins it.
function headersOf(req: http.IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = Object.create(null)
  for (const [name, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers[name] = Array.isArray(value) ? value.join(HEADER_LIST_SEPARATOR) : value
  }
  return headers
}

function hasConnectionToken(connection: string | undefined, token: string): boolean {
  return connection !== undefined && connection.toLowerCase().split(CONNECTION_TOKEN_SEPARATOR).some((item) => item.trim() === token)
}

function versionOf(req: http.IncomingMessage): MinorVersion {
  return req.httpVersionMinor === HttpMinorVersion.Http10 ? HttpMinorVersion.Http10 : HttpMinorVersion.Http11
}

function keepAliveOf(req: http.IncomingMessage): boolean {
  const connection = req.headers[HttpHeader.Connection]
  if (versionOf(req) === HttpMinorVersion.Http11) return !hasConnectionToken(connection, HeaderValue.Close)
  return hasConnectionToken(connection, HeaderValue.KeepAlive)
}

// A body is complete, over the limit (answered 413), unstorable because its storage could not be allocated (reported and
// answered 500), or cut short by the client (no answer). After a refusal the rest of the body is read and dropped.
const BodyKind = { Complete: 'body', TooLarge: 'too-large', Unstorable: 'unstorable', Aborted: 'aborted' } as const
type BodyResult =
  | { readonly kind: typeof BodyKind.Complete; readonly body: Buffer }
  | { readonly kind: typeof BodyKind.TooLarge }
  | { readonly kind: typeof BodyKind.Unstorable; readonly error: Error }
  | { readonly kind: typeof BodyKind.Aborted }

const TOO_LARGE: BodyResult = { kind: BodyKind.TooLarge }
const ABORTED: BodyResult = { kind: BodyKind.Aborted }

// Storage that cannot be allocated is a result: a throw out of a stream listener would reach no handler and end the process.
function storing(store: () => BodyResult | undefined): BodyResult | undefined {
  try {
    return store()
  } catch (error: unknown) {
    return { kind: BodyKind.Unstorable, error: toError(error) }
  }
}

// Every listener is taken off once the body settles: one left on `close` would run after every reply. Without an `error`
// listener, node:http does not emit a later request error, so removing it cannot crash the process. The promise never rejects.
function collectBody(req: http.IncomingMessage, maxBytes: number): Promise<BodyResult> {
  return new Promise((resolve) => {
    const declared = req.headers[HttpHeader.TransferEncoding] === undefined ? declaredLength(req) : undefined
    const body = new BodyBuffer(maxBytes, declared)
    const settle = (result: BodyResult | undefined): void => {
      if (result === undefined) return
      req.off(SocketEvent.Data, collect).off(SocketEvent.End, complete).off(SocketEvent.Error, abort).off(SocketEvent.Close, abort)
      resolve(result)
    }
    const collect = (chunk: Buffer): void => { settle(storing(() => (body.append(chunk) ? undefined : TOO_LARGE))) }
    const complete = (): void => { settle(storing(() => ({ kind: BodyKind.Complete, body: body.take() }))) }
    const abort = (): void => { settle(ABORTED) }
    req.on(SocketEvent.Data, collect).on(SocketEvent.End, complete).on(SocketEvent.Error, abort).on(SocketEvent.Close, abort)
  })
}

// The length the client declares before the body. A missing or malformed value counts as zero.
function declaredLength(req: http.IncomingMessage): number {
  const length = Number(req.headers[HttpHeader.ContentLength] ?? 0)
  return Number.isFinite(length) ? length : 0
}

const declaresBody = (req: http.IncomingMessage): boolean =>
  req.headers[HttpHeader.ContentLength] !== undefined || req.headers[HttpHeader.TransferEncoding] !== undefined

// `node:http` keeps the first Host and drops a second one, so the repeat only shows in the raw list (RFC 9112 section 3.2: answer 400).
function repeatsHost(rawHeaders: readonly string[]): boolean {
  let seen = false
  for (let index = 0; index < rawHeaders.length; index += RAW_FIELD_STRIDE) {
    if (rawHeaders[index]?.toLowerCase() !== HttpHeader.Host) continue
    if (seen) return true
    seen = true
  }
  return false
}

function rawRequestOf(req: http.IncomingMessage, body: Buffer): RawRequest {
  const headers = headersOf(req)
  const hasBody = declaresBody(req)
  return {
    method: req.method ?? '',
    target: req.url ?? '/',
    version: versionOf(req),
    headers,
    keepAlive: keepAliveOf(req),
    expectContinue: req.headers.expect?.toLowerCase() === HeaderValue.Continue100,
    hasBody,
    body,
    remoteAddress: req.socket.remoteAddress
  }
}

// The length is always stated, so no body is sent chunked. A HEAD response states the length its GET would have had.
function headersFor(status: number, headers: ResponseHeaders | undefined, body: Buffer | string | null | undefined): http.OutgoingHttpHeaders {
  const outgoing = withoutFraming(headers)
  if (!forbidsBody(status)) outgoing[HttpHeader.ContentLength] = Buffer.byteLength(body ?? '')
  return outgoing
}

// A failed write leaves node:http's statusMessage behind, so the phrase is set again. A response that already began is cut off.
function failWithServerError(res: http.ServerResponse, cause: unknown, onError: ErrorSink, requestId: string | undefined): number {
  reportTo(onError, cause)
  if (res.headersSent) {
    res.destroy()
    return HttpStatus.InternalServerError
  }
  const phrase = reasonPhrase(HttpStatus.InternalServerError)
  discardFailedReplyHeaders(res)
  res.statusMessage = phrase
  res.writeHead(HttpStatus.InternalServerError, lowerCaseHeaders(withRequestId({ ...TEXT_PLAIN, [HttpHeader.ContentLength]: Buffer.byteLength(phrase) }, requestId)))
  res.end(phrase)
  return HttpStatus.InternalServerError
}

// A failed writeHead may already have copied part of the reply's headers onto the response. Only the drain's
// `Connection: close` is kept.
function discardFailedReplyHeaders(res: http.ServerResponse): void {
  const connection = res.getHeader(HttpHeader.Connection)
  for (const name of res.getHeaderNames()) res.removeHeader(name)
  if (connection !== undefined) res.setHeader(HttpHeader.Connection, connection)
}

// `node:http` throws on unsendable headers; the responder turns that into a 500, as the own stack does.
function writeOrFail(res: http.ServerResponse, status: number, headers: ResponseHeaders | undefined, body: Buffer | string | null | undefined, onError: ErrorSink): number {
  try {
    res.writeHead(status, headersFor(status, headers, body))
    res.end(forbidsBody(status) ? undefined : (body ?? undefined))
    return status
  } catch (error: unknown) {
    return failWithServerError(res, error, onError, requestIdOf(headers))
  }
}

const isHeadRequest = (res: http.ServerResponse): boolean => res.req.method === HttpMethod.HEAD

// A stream has no known length, so the head states none and the body goes out chunked.
// When no body may follow (HEAD, 204, 304) the source is destroyed unread.
function streamOrFail(res: http.ServerResponse, status: number, headers: ResponseHeaders | undefined, source: Readable, onError: ErrorSink): number {
  const bodyless = forbidsBody(status) || isHeadRequest(res)
  try {
    res.writeHead(status, withoutFraming(headers))
  } catch (error: unknown) {
    source.destroy()
    return failWithServerError(res, error, onError, requestIdOf(headers))
  }
  if (bodyless) {
    source.destroy()
    res.end()
    return status
  }
  pipeSource(res, source, onError)
  return status
}

// A source that failed is reported; a client that left (premature close, source not failed) is not.
function pipeSource(res: http.ServerResponse, source: Readable, onError: ErrorSink): void {
  res.once(SocketEvent.Close, () => { source.destroy() })
  pipeline(source, res, (err) => {
    if (!err) return
    if (source.errored) reportTo(onError, source.errored)
    res.destroy()
  })
}

function sendBody(res: http.ServerResponse, status: number, headers: ResponseHeaders | undefined, body: ReplyBody | undefined, onError: ErrorSink): number {
  return body instanceof Readable ? streamOrFail(res, status, headers, body, onError) : writeOrFail(res, status, headers, body, onError)
}

// While the server drains, every response tells the client to close, so no keep-alive connection outlives shutdown.
// The getter lives on the prototype: an accessor in an object literal would allocate a new function for every request.
class NodeResponder implements Responder {
  readonly #res: http.ServerResponse
  readonly #isDraining: () => boolean
  readonly #onError: ErrorSink
  #sent = false

  constructor(res: http.ServerResponse, isDraining: () => boolean, onError: ErrorSink) {
    this.#res = res
    this.#isDraining = isDraining
    this.#onError = onError
  }

  get sent(): boolean { return this.#sent }

  send(status: number, headers?: ResponseHeaders, body?: ReplyBody): number {
    if (this.#sent) return 0
    this.#sent = true
    if (this.#isDraining()) this.#res.setHeader(HttpHeader.Connection, HeaderValue.Close)
    return sendBody(this.#res, status, headers, body, this.#onError)
  }
}

function responderFor(res: http.ServerResponse, isDraining: () => boolean, onError: ErrorSink): Responder {
  return new NodeResponder(res, isDraining, onError)
}

// Contract: a handler has sent its reply by the time it settles. One that settled without sending is answered 500.
function answerIfSilent(responder: Responder): void {
  if (!responder.sent) responder.send(HttpStatus.InternalServerError, TEXT_PLAIN, reasonPhrase(HttpStatus.InternalServerError))
}

// No count is over NaN or Infinity, so either would turn a limit off, and a negative or zero one would refuse everything; the transport fails closed at start-up instead.
function positiveLimit(name: string, value: number): number {
  if (Number.isSafeInteger(value) && value > 0) return value
  throw new RangeError(NodeTransportMessage.invalidLimit(name, value))
}

function serverOptionsFor(options: NodeTransportOptions): http.ServerOptions {
  const headersTimeout = options.headersTimeoutMs ?? ServerDefaults.headersTimeoutMs
  const requestTimeout = options.requestTimeoutMs ?? ServerDefaults.requestTimeoutMs
  const connectionsCheckingInterval = connectionCheckIntervalMs(headersTimeout, requestTimeout)
  return {
    headersTimeout,
    requestTimeout,
    keepAliveTimeout: options.keepAliveTimeoutMs ?? ServerDefaults.keepAliveTimeoutMs,
    maxHeaderSize: options.maxHeaderBytes ?? ParserDefaults.maxHeaderBytes,
    ...(connectionsCheckingInterval === undefined ? {} : { connectionsCheckingInterval })
  }
}

/** HTTP/1.1 on `node:http`. Implements `Transport`: the same request and response contract as the own stack. */
export class NodeHttpTransport implements Transport {
  readonly #server: http.Server
  readonly #handler: RawHandler
  readonly #maxBodyBytes: number
  readonly #bodyLimitFor: BodyLimitFor | undefined
  readonly #onError: ((err: unknown) => void) | undefined
  readonly #maxHeaders: number
  readonly #refusedSockets = new WeakSet<Socket>()
  #draining = false

  // `node:http` silently drops every field past `maxHeadersCount`, so it keeps one more than the limit and the transport refuses it.
  constructor(handler: RawHandler, options: NodeTransportOptions = {}) {
    this.#handler = handler
    this.#maxBodyBytes = positiveLimit('maxBodyBytes', options.maxBodyBytes ?? ParserDefaults.maxBodyBytes)
    this.#bodyLimitFor = options.bodyLimitFor
    this.#onError = options.onError
    this.#maxHeaders = positiveLimit('maxHeaders', options.maxHeaders ?? ParserDefaults.maxHeaders)
    this.#server = http.createServer(serverOptionsFor(options), (req, res) => { this.#serve(req, res, this.#bodyLimitOf(req)) })
    this.#server.maxRequestsPerSocket = options.maxRequestsPerSocket ?? ServerDefaults.maxRequestsPerSocket
    this.#server.maxHeadersCount = this.#maxHeaders + 1
    this.#server.on(ServerEvent.CheckContinue, (req, res) => this.#continueOrRefuse(req, res))
  }

  listen(port: number, host: string = ServerDefaults.host): Promise<AddressInfo> {
    return new Promise((resolve, reject) => {
      this.#server.once(ServerEvent.Error, reject)
      this.#server.listen(port, host, () => {
        this.#server.off(ServerEvent.Error, reject)
        const address = this.#server.address()
        if (typeof address === 'object' && address !== null) resolve(address)
        else reject(new Error(NodeTransportMessage.AddressUnavailable))
      })
    })
  }

  /** Stop accepting, let in-flight requests finish, drop idle connections; force the rest after `graceMs`. */
  close(graceMs: number = ServerDefaults.closeGraceMs): Promise<void> {
    this.#draining = true
    return new Promise((resolve) => {
      this.#server.close(() => { clearTimeout(force); resolve() })
      this.#server.closeIdleConnections()
      const force = setTimeout(() => { this.#server.closeAllConnections() }, graceMs)
      force.unref()
    })
  }

  // Refuses before the client is told to send the body: a request refused for its head must not get a 100.
  #continueOrRefuse(req: http.IncomingMessage, res: http.ServerResponse): void {
    const limit = this.#bodyLimitOf(req)
    if (this.#refusalOf(req, limit) === undefined) res.writeContinue()
    this.#serve(req, res, limit)
  }

  // The status a request is refused with from its head alone, in the own server's order: version, field count, fields, body length.
  #refusalOf(req: http.IncomingMessage, limit: number): HttpStatus | undefined {
    if (req.httpVersionMajor !== SUPPORTED_MAJOR_VERSION) return HttpStatus.HttpVersionNotSupported
    if (req.rawHeaders.length / RAW_FIELD_STRIDE > this.#maxHeaders) return HttpStatus.RequestHeaderFieldsTooLarge
    if (repeatsHost(req.rawHeaders)) return HttpStatus.BadRequest
    if (declaredLength(req) > limit) return HttpStatus.ContentTooLarge
    return undefined
  }

  // Only a request that declares a body has a use for a limit, so a GET costs no lookup.
  #bodyLimitOf(req: http.IncomingMessage): number {
    if (!declaresBody(req)) return this.#maxBodyBytes
    return this.#bodyLimitFor?.(req.method ?? '', req.url ?? '/') ?? this.#maxBodyBytes
  }

  // `Connection: close` makes node:http destroy the socket once the reply is flushed, and unread body bytes turn that into a reset.
  // So the socket is kept until the body is discarded.
  #refuse(req: http.IncomingMessage, res: http.ServerResponse, status: number): void {
    const socket = req.socket
    this.#refusedSockets.add(socket)
    socket.destroySoon = (): void => undefined
    res.once(SocketEvent.Finish, () => { discardRefusedBody(socket) })
    req.resume()
    responderFor(res, () => this.#draining, this.#onError).send(status, REFUSAL_HEADERS, reasonPhrase(status))
  }

  // The refusal told the client the connection closes, so a request that was already pipelined behind it is not run.
  // A request without a body is answered without waiting for one.
  #serve(req: http.IncomingMessage, res: http.ServerResponse, limit: number): void {
    if (this.#refusedSockets.has(req.socket)) return
    const refusal = this.#refusalOf(req, limit)
    if (refusal !== undefined) {
      this.#refuse(req, res, refusal)
      return
    }
    if (!declaresBody(req)) {
      this.#respond(req, res, EMPTY_BODY)
      return
    }
    void collectBody(req, limit).then((received) => { this.#answer(req, res, received) })
  }

  #answer(req: http.IncomingMessage, res: http.ServerResponse, received: BodyResult): void {
    if (received.kind === BodyKind.Aborted) return
    if (received.kind === BodyKind.Complete) {
      this.#respond(req, res, received.body)
      return
    }
    if (received.kind === BodyKind.Unstorable) reportTo(this.#onError, received.error)
    this.#refuse(req, res, received.kind === BodyKind.TooLarge ? HttpStatus.ContentTooLarge : HttpStatus.InternalServerError)
  }

  #respond(req: http.IncomingMessage, res: http.ServerResponse, body: Buffer): void {
    const responder = responderFor(res, () => this.#draining, this.#onError)
    const pending = this.#call(req, body, responder)
    if (pending === undefined) {
      answerIfSilent(responder)
      return
    }
    void pending.then(() => { answerIfSilent(responder) }, (err: unknown) => {
      reportTo(this.#onError, err)
      answerIfSilent(responder)
    })
  }

  // Only a handler that returns a thenable is waited for. One that throws is reported, then answered like one that settled.
  #call(req: http.IncomingMessage, body: Buffer, responder: Responder): Promise<unknown> | undefined {
    try {
      const settled = this.#handler(rawRequestOf(req, body), responder)
      return isThenable(settled) ? Promise.resolve(settled) : undefined
    } catch (err) {
      reportTo(this.#onError, err)
      return undefined
    }
  }
}
