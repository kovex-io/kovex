import net from 'node:net'
import { HttpStatus, reasonPhrase } from '../support/http/status.ts'
import { ConnectionTimers, type TimerConfig } from './connection-timers.ts'
import { HttpParser, HttpParseError, type ParserLimits } from './parser.ts'
import { parseError } from './parse-error.ts'
import { writeResponse } from './response-writer.ts'
import { ContinueResponse, HttpMinorVersion, SocketEvent } from '../http/protocol.ts'
import { reportTo, requestIdOf, withRequestId } from '../http/error-sink.ts'
import type { BodyLimitFor, RawHandler, RawRequest, ReplyBody, RequestHead, Responder, ResponseHeaders } from '../http/transport.ts'
import { HttpHeader } from '../support/http/http-header.ts'
import { HttpMethod } from '../support/http/http-method.ts'
import { ContentType } from '../support/http/media-type.ts'
import { UNLIMITED_REQUESTS } from '../http/defaults.ts'
import { discardRefusedBody } from '../http/discard-refused-body.ts'
import { BodyBuffer } from '../http/body-buffer.ts'
import { BodyFramingKind, type BodyFraming } from './head-parser.ts'

/** Open: requests are read. ReadStopped: a refusal is queued and nothing more is read; the replies owed still go out. Closing: the reply being written is the last. Discarding: a size refusal is sent and the rest of the body is read and dropped. */
const ConnectionPhase = { Open: 'open', ReadStopped: 'read-stopped', Closing: 'closing', Discarding: 'discarding' } as const
type ConnectionPhase = (typeof ConnectionPhase)[keyof typeof ConnectionPhase]
type QueueItem = { req: RawRequest } | { error: HttpParseError }

export interface ConnectionConfig {
  handler: RawHandler
  limits?: Partial<ParserLimits>
  bodyLimitFor?: BodyLimitFor
  onError?: (err: unknown) => void
  /** Requests served per connection before it is closed; `UNLIMITED_REQUESTS` (0) never closes for this reason. */
  maxRequests: number
  /** Max pipelined requests queued before reading pauses. */
  maxPipelined: number
  timeouts: TimerConfig
  isDraining(): boolean
  /** The `Date` header value for a response written now. */
  httpDate(): string
  onClosed(conn: Connection): void
}

const INTERNAL_ERROR_TEXT = reasonPhrase(HttpStatus.InternalServerError)
const TEXT_PLAIN = { [HttpHeader.ContentType]: ContentType.Text }
const NO_BODY_BYTES = 0
// Nothing can be appended to a buffer of no bytes, so one is shared by every request without a body.
const NO_BODY = new BodyBuffer(NO_BODY_BYTES, NO_BODY_BYTES)

// The parser already holds the body to its limit; the buffer owns the bytes, and an append it refuses fails closed as a 413.
function bodyBufferFor(framing: BodyFraming): BodyBuffer {
  if (framing.kind === BodyFramingKind.Fixed) return new BodyBuffer(framing.length, framing.length)
  if (framing.kind === BodyFramingKind.Chunked) return new BodyBuffer(framing.bodyLimit, undefined)
  return NO_BODY
}

/** One client socket: parses requests, answers them in order, applies backpressure and timeouts. */
export class Connection {
  readonly #socket: net.Socket
  readonly #cfg: ConnectionConfig
  readonly #timers: ConnectionTimers
  readonly #parser: HttpParser
  readonly #queue: QueueItem[] = []
  #head: RequestHead | null = null
  #body: BodyBuffer = NO_BODY
  #busy = false
  #phase: ConnectionPhase = ConnectionPhase.Open
  #continuePending = false
  #served = 0

  constructor(socket: net.Socket, cfg: ConnectionConfig) {
    this.#socket = socket
    this.#cfg = cfg
    this.#timers = this.#createTimers()
    socket.setNoDelay(true)
    this.#parser = this.#createParser()
    this.#bindSocket()
    this.#timers.startIdle()
  }

  #createTimers(): ConnectionTimers {
    const requestTimeout = (): void => {
      // A message timer can outlive the closing reply. Closing never goes back to ReadStopped.
      if (this.#phase !== ConnectionPhase.Open) return
      this.#refuse(new HttpParseError(HttpStatus.RequestTimeout, reasonPhrase(HttpStatus.RequestTimeout)))
      void this.#pump()
    }
    const destroy = (): void => { this.#socket.destroy() }
    return new ConnectionTimers(this.#cfg.timeouts, { headers: requestTimeout, request: requestTimeout, idle: destroy, drain: destroy })
  }

  #createParser(): HttpParser {
    return new HttpParser({
      onHead: (head, framing) => { this.#onHead(head, framing) },
      onBody: (chunk) => { if (!this.#storing(() => this.#body.append(chunk))) throw parseError.bodyTooLarge() },
      onEnd: () => { this.#onMessageEnd() }
    }, this.#cfg.limits, this.#cfg.bodyLimitFor)
  }

  #bindSocket(): void {
    const socket = this.#socket
    socket.on(SocketEvent.Data, (chunk: Buffer) => this.#onData(chunk))
    socket.on(SocketEvent.Error, () => socket.destroy())
    // Once our side is ended and flushed, close for good: don't wait for the peer's FIN.
    socket.on(SocketEvent.Finish, () => { if (this.#phase !== ConnectionPhase.Discarding) socket.destroy() })
    // Resume answering once the client has read what we already wrote.
    socket.on(SocketEvent.Drain, () => { this.#timers.clearDrain(); void this.#pump() })
    socket.on(SocketEvent.Close, () => { this.#timers.clearAll(); this.#cfg.onClosed(this) })
  }

  #onHead(head: RequestHead, framing: BodyFraming): void {
    this.#timers.headParsed()
    this.#head = head
    this.#body = bodyBufferFor(framing)
    if (!head.expectContinue || this.#phase === ConnectionPhase.Closing) return
    // An interim response must not overtake earlier responses on the wire.
    if (!this.#busy && this.#queue.length === 0) this.#socket.write(ContinueResponse)
    else this.#continuePending = true
  }

  // Storage that cannot be allocated is the server's failure, not the client's: it is reported and refused with 500.
  #storing<Stored>(store: () => Stored): Stored {
    try {
      return store()
    } catch (error: unknown) {
      reportTo(this.#cfg.onError, error)
      throw new HttpParseError(HttpStatus.InternalServerError, INTERNAL_ERROR_TEXT)
    }
  }

  #onMessageEnd(): void {
    const head = this.#head
    if (head === null) return
    this.#head = null
    this.#queue.push({ req: { ...head, body: this.#storing(() => this.#takeBody()), remoteAddress: this.#socket.remoteAddress } })
    this.#timers.messageEnded()
    this.#continuePending = false
  }

  #takeBody(): Buffer {
    const body = this.#body.take()
    this.#body = NO_BODY
    return body
  }

  #onData(chunk: Buffer): void {
    if (this.#phase !== ConnectionPhase.Open) return
    this.#timers.clearIdle()
    try {
      this.#parser.push(chunk)
    } catch (err) {
      this.#refuse(err instanceof HttpParseError ? err : new HttpParseError(HttpStatus.BadRequest, reasonPhrase(HttpStatus.BadRequest)))
    }
    if (this.#phase === ConnectionPhase.Open && this.#parser.inMessage) this.#timers.messageStarted()
    if (this.#queue.length >= this.#cfg.maxPipelined || this.#socket.writableNeedDrain) this.#socket.pause()
    void this.#pump()
  }

  /** Reading ends with a refusal. The replies already owed go out first; the refusal is then the closing reply. */
  #refuse(error: HttpParseError): void {
    this.#timers.messageEnded()
    this.#queue.push({ error })
    this.#phase = ConnectionPhase.ReadStopped
  }

  #pump(): void {
    if (this.#busy) return
    if (this.#socket.writableNeedDrain) {
      this.#waitForDrain()
      return
    }
    const item = this.#queue.shift()
    if (item === undefined) this.#rest()
    else this.#serveNext(item)
  }

  // Backpressure: stop reading and answering until the client drains what we've written.
  #waitForDrain(): void {
    this.#socket.pause()
    this.#timers.startDrain()
  }

  /** Nothing is queued: read again, or close when the server is closing and no request is half received. */
  #rest(): void {
    this.#flushPendingContinue()
    if (this.#phase !== ConnectionPhase.Open) return
    if (this.#cfg.isDraining() && !this.#parser.inMessage) {
      this.#closeAfterWrite()
      return
    }
    this.#socket.resume()
    this.#timers.startIdle()
  }

  #flushPendingContinue(): void {
    if (!this.#continuePending || this.#phase === ConnectionPhase.Closing || !this.#parser.inMessage) return
    this.#continuePending = false
    this.#socket.write(ContinueResponse)
  }

  #serveNext(item: QueueItem): void {
    this.#busy = true
    if (!('error' in item)) {
      void this.#serve(item.req)
      return
    }
    this.#writeFailure(item.error.status, item.error.message)
    if (item.error.status === HttpStatus.ContentTooLarge) this.#discardAfterWrite()
    else this.#closeAfterWrite()
    this.#busy = false
  }

  #reachedRequestLimit(): boolean {
    return this.#cfg.maxRequests !== UNLIMITED_REQUESTS && this.#served >= this.#cfg.maxRequests
  }

  async #serve(req: RawRequest): Promise<void> {
    this.#served++
    const mustClose = !req.keepAlive || this.#cfg.isDraining() || this.#reachedRequestLimit()
    const responder = this.#responderFor(req, mustClose)
    try {
      await this.#cfg.handler(req, responder)
    } catch (err) {
      reportTo(this.#cfg.onError, err)
    }
    // Contract: the response is sent by the time the handler settles. Otherwise the next
    // pipelined response would be written out of order, so answer 500 and close.
    if (!responder.sent) {
      this.#phase = ConnectionPhase.Closing // makes the 500 carry "connection: close"
      responder.send(HttpStatus.InternalServerError, TEXT_PLAIN, INTERNAL_ERROR_TEXT)
    }
    this.#busy = false
    if (!this.#socket.destroyed && !this.#socket.writableEnded) void this.#pump()
  }

  #responderFor(req: RawRequest, mustClose: boolean): Responder {
    const state = { sent: false }
    return {
      get sent() { return state.sent },
      send: (status, headers, body) => {
        if (state.sent) return 0
        state.sent = true
        return this.#sendResponse(req, mustClose, status, headers, body)
      }
    }
  }

  #sendResponse(req: RawRequest, mustClose: boolean, status: number, headers: ResponseHeaders | undefined, body: ReplyBody | undefined): number {
    // ReadStopped keeps the connection open here: the refusal queued behind this reply is the closing one.
    const keepAlive = !mustClose && this.#phase !== ConnectionPhase.Closing && !this.#cfg.isDraining()
    try {
      writeResponse(this.#socket, {
        status, headers, body: body ?? null, keepAlive,
        http10: req.version === HttpMinorVersion.Http10, isHead: req.method === HttpMethod.HEAD, date: this.#cfg.httpDate()
      })
    } catch (error: unknown) {
      return this.#failResponse(error, headers)
    }
    if (!keepAlive) this.#closeAfterWrite()
    return status
  }

  #failResponse(error: unknown, headers: ResponseHeaders | undefined): number {
    reportTo(this.#cfg.onError, error)
    this.#writeFailure(HttpStatus.InternalServerError, INTERNAL_ERROR_TEXT, requestIdOf(headers))
    this.#closeAfterWrite()
    return HttpStatus.InternalServerError
  }

  #writeFailure(status: number, message: string, requestId?: string): void {
    writeResponse(this.#socket, {
      status, headers: withRequestId(TEXT_PLAIN, requestId), body: message, keepAlive: false, http10: false, isHead: false, date: this.#cfg.httpDate()
    })
  }

  #discardAfterWrite(): void {
    this.#phase = ConnectionPhase.Discarding
    this.#queue.length = 0
    discardRefusedBody(this.#socket)
  }

  #closeAfterWrite(): void {
    this.#phase = ConnectionPhase.Closing
    this.#queue.length = 0
    this.#socket.end()
    this.#timers.startDrain()
  }

  /** Called on shutdown: drop idle connections, let busy ones finish then close. */
  // A reply still in the socket buffer is ended, not cut off: the socket is destroyed once its output is flushed.
  drain(): void {
    if (this.#phase === ConnectionPhase.Discarding) return
    if (this.#busy || this.#queue.length !== 0 || (this.#parser.inMessage && !this.#parser.dead)) return
    if (this.#socket.writableLength > 0) this.#socket.end()
    else this.#socket.destroy()
  }

  destroy(): void { this.#socket.destroy() }
}

