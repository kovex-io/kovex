import type { Readable } from 'node:stream'
import type { ResponseHeaderValue } from '../support/http/http-header.ts'
import type { MinorVersion } from './protocol.ts'

/** A request as a transport parsed it, before its body. Header names are lower-case; repeated fields are joined. */
export interface RequestHead {
  method: string
  target: string
  version: MinorVersion
  headers: Record<string, string>
  keepAlive: boolean
  expectContinue: boolean
  hasBody: boolean
}

/** A complete request as a transport hands it to the app's handler. */
export interface RawRequest extends RequestHead {
  body: Buffer
  remoteAddress: string | undefined
}

/** A body is bytes, text, nothing, or a stream sent chunked (the node transport only). */
export type ReplyBody = Buffer | string | null | Readable

export type { ResponseHeaderValue }

/** Reply headers by name. */
export type ResponseHeaders = Record<string, ResponseHeaderValue>

/** Sends the one response to a request. */
export interface Responder {
  /**
   * Send the response. Only the first call has an effect.
   * Returns the status actually written (500 if the response was unsendable), 0 if already sent.
   */
  send(status: number, headers?: ResponseHeaders, body?: ReplyBody): number
  readonly sent: boolean
}

/** Contract: the response must be sent by the time the handler (or its promise) settles. */
export type RawHandler = (req: RawRequest, res: Responder) => unknown

/** What the application needs from a network layer; `NodeHttpTransport` is the default implementation. */
export interface Transport {
  listen(port: number, host: string): Promise<{ port: number; address: string }>
  /** Stop accepting, finish in-flight requests, close idle connections. */
  close(): Promise<void>
}

/** The body limit a route declares for a request, or `undefined` when the transport's own limit applies. */
export type BodyLimitFor = (method: string, target: string) => number | undefined

/** Builds the transport an app listens with, from its handler and its per-route body limits. */
export type TransportFactory = (handler: RawHandler, bodyLimitFor: BodyLimitFor) => Transport
