import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { HttpHeader, HeaderValue } from '../src/support/http/http-header.ts'
import { MediaType, ContentType } from '../src/support/http/media-type.ts'

test('HttpMethod names map to the upper-case method strings', () => {
  assert.deepEqual({ ...HttpMethod }, {
    GET: 'GET', POST: 'POST', PUT: 'PUT', PATCH: 'PATCH', DELETE: 'DELETE', HEAD: 'HEAD', OPTIONS: 'OPTIONS'
  })
})

test('HttpHeader values are lower-case header names', () => {
  for (const [name, value] of Object.entries(HttpHeader)) {
    assert.equal(value, value.toLowerCase(), name)
    assert.match(value, /^[a-z][a-z0-9-]*$/, name)
  }
  assert.equal(HttpHeader.ContentType, 'content-type')
  assert.equal(HttpHeader.ContentLength, 'content-length')
  assert.equal(HttpHeader.XRequestId, 'x-request-id')
  assert.equal(HttpHeader.TransferEncoding, 'transfer-encoding')
})

test('header values for protocol tokens', () => {
  assert.equal(HeaderValue.Chunked, 'chunked')
  assert.equal(HeaderValue.Close, 'close')
  assert.equal(HeaderValue.KeepAlive, 'keep-alive')
  assert.equal(HeaderValue.Continue100, '100-continue')
})

test('MediaType is the bare type; ContentType adds the charset where replies need it', () => {
  assert.equal(MediaType.Json, 'application/json')
  assert.equal(ContentType.Json, 'application/json; charset=utf-8')
  assert.equal(ContentType.Text, 'text/plain; charset=utf-8')
  assert.equal(ContentType.OctetStream, 'application/octet-stream')
  assert.equal(ContentType.ProblemJson, 'application/problem+json')
})

// compile-time: closed unions
export const m: HttpMethod = HttpMethod.GET
// @ts-expect-error not a known method
export const bad: HttpMethod = 'FETCH'
