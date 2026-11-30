import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { createLogger } from '../src/support/logging/logger.ts'
import { HttpError } from '../src/support/errors/errors.ts'
import { prefersMediaType } from '../src/support/http/media-range.ts'
import { MediaType } from '../src/support/http/media-type.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'

const JSON_RIVALS: readonly string[] = [MediaType.Json, MediaType.ProblemJson]
const BROWSER_ACCEPT = 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8'
const CLIENT_ACCEPT = '*/*'
const NOT_FOUND = 404
const BAD_REQUEST = 400

describe('prefersMediaType: only an explicit, non-refused range counts', () => {
  const table: Array<{ accept: string | undefined; expected: boolean; why: string }> = [
    { accept: BROWSER_ACCEPT, expected: true, why: 'a browser lists text/html explicitly' },
    { accept: CLIENT_ACCEPT, expected: false, why: 'a wildcard does not express a preference' },
    { accept: 'text/html;q=0', expected: false, why: 'a refused range does not count' },
    { accept: MediaType.Json, expected: false, why: 'JSON is preferred over HTML here' },
    { accept: undefined, expected: false, why: 'no header means no preference' },
    { accept: 'application/json, text/html;q=0.1', expected: false, why: 'a client that ranks JSON above HTML is not a browser' },
    { accept: 'text/html, application/json;q=0.5', expected: true, why: 'HTML ranked above JSON is a preference' }
  ]
  for (const row of table) {
    test(row.why, () => {
      assert.equal(prefersMediaType(row.accept, MediaType.Html, JSON_RIVALS), row.expected)
    })
  }
})

describe('an unknown route answers in the representation the client asked for', () => {
  test('a browser gets the 404 status with an empty body and no content type, so it shows its own page', async () => {
    const responder = new RecordingResponder()
    await new Kovex({ dev: false }).handler()(rawRequest({ method: HttpMethod.GET, target: '/nope', headers: { accept: BROWSER_ACCEPT } }), responder)
    assert.equal(responder.status, NOT_FOUND)
    assert.equal(responder.body, null)
    assert.equal(responder.headers['content-type'], undefined)
  })

  test('a client that accepts anything gets the problem JSON', async () => {
    const responder = new RecordingResponder()
    await new Kovex({ dev: false }).handler()(rawRequest({ method: HttpMethod.GET, target: '/nope', headers: { accept: CLIENT_ACCEPT } }), responder)
    assert.equal(responder.status, NOT_FOUND)
    assert.match(String(responder.headers['content-type']), /problem\+json/)
  })
})

describe('a browser error keeps its detail in the server log, not in the response', () => {
  test('in dev mode the detail of a 400 is written to the log, and the response body stays empty', async () => {
    const lines: string[] = []
    const app = new Kovex({ dev: true, logger: createLogger({ format: 'json', color: false, write: (line) => lines.push(line) }) })
    app.get('/bad', () => { throw new HttpError(BAD_REQUEST, 'the name field is required') })
    const responder = new RecordingResponder()
    await app.handler()(rawRequest({ method: HttpMethod.GET, target: '/bad', headers: { accept: BROWSER_ACCEPT } }), responder)
    assert.equal(responder.body, null)
    assert.ok(lines.some((line) => line.includes('the name field is required')), lines.join('\n'))
  })
})

describe('error replies say that they depend on Accept', () => {
  test('a browser error and a client error both carry Vary: Accept', async () => {
    for (const accept of [BROWSER_ACCEPT, CLIENT_ACCEPT]) {
      const responder = new RecordingResponder()
      await new Kovex({ dev: false }).handler()(rawRequest({ method: HttpMethod.GET, target: '/nope', headers: { accept } }), responder)
      assert.equal(responder.headers['vary'], 'accept', accept)
    }
  })
})
