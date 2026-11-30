import { HeaderValue, HttpHeader } from '../support/http/http-header.ts'
import { reasonPhrase } from '../support/http/status.ts'
import { HttpVersion, ILLEGAL_HEADER_VALUE_CHARACTER, LineBreak } from '../http/protocol.ts'
import type { ResponseHeaders } from '../http/transport.ts'
import { assertHeaderName, FRAMING_HEADERS, lowerCaseHeaders, ResponseHeaderMessage } from '../http/response-headers.ts'

const LINE_END = LineBreak.Crlf.toString()
const MANAGED_HEADERS: ReadonlySet<string> = new Set([...FRAMING_HEADERS, HttpHeader.Connection, HttpHeader.Date])

const headerLine = (name: string, value: string | number): string => `${name}: ${value}${LINE_END}`

const statusLine = (status: number): string =>
  `${HttpVersion.Http11} ${status} ${reasonPhrase(status)}${LINE_END}`

function safeHeaderLine(name: string, value: string | number): string {
  if (ILLEGAL_HEADER_VALUE_CHARACTER.test(String(value))) throw new Error(ResponseHeaderMessage.unsafeHeader(name))
  return headerLine(name, value)
}

function callerHeaderLines(headers: ResponseHeaders | undefined): string {
  let lines = ''
  const outgoing = lowerCaseHeaders(headers, MANAGED_HEADERS)
  for (const name of Object.keys(outgoing)) {
    assertHeaderName(name)
    const value = outgoing[name]
    if (value === undefined) continue
    lines += typeof value === 'object' ? value.map((each) => safeHeaderLine(name, each)).join('') : safeHeaderLine(name, value)
  }
  return lines
}

function connectionLine(keepAlive: boolean, http10: boolean): string {
  if (!keepAlive) return headerLine(HttpHeader.Connection, HeaderValue.Close)
  return http10 ? headerLine(HttpHeader.Connection, HeaderValue.KeepAlive) : ''
}

export function buildHead(
  status: number, headers: ResponseHeaders | undefined, bodyLength: number | null,
  keepAlive: boolean, http10: boolean, date: string
): string {
  const lengthLine = bodyLength === null ? '' : headerLine(HttpHeader.ContentLength, bodyLength)
  return statusLine(status) + headerLine(HttpHeader.Date, date) + callerHeaderLines(headers)
    + lengthLine + connectionLine(keepAlive, http10) + LINE_END
}
