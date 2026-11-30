import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type as t } from 'typebox'
import { Kovex, type KovexOptions } from '../src/app/app.ts'
import { ResponseMode } from '../src/app/contract/contract-guard.ts'
import type { Handler } from '../src/context/ctx.ts'
import type { RouteMeta } from '../src/routing/spec.ts'
import type { ErrorBody } from '../src/support/errors/error-body.ts'
import { ErrorCode } from '../src/support/errors/error-code.ts'
import { HttpError } from '../src/support/errors/errors.ts'
import type { Failure } from '../src/support/errors/failure.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { createLogger, type Fields, type Logger } from '../src/support/logging/logger.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'

const OK = 200
const NOT_FOUND = 404
const CONFLICT = 409
const GONE = 410
const TOO_MANY = 429
const INTERNAL = 500
const CHALLENGE_HEADER = 'www-authenticate'
const HTML = 'text/html'

const User = t.Object({ id: t.String() })
const withContract = { response: { [OK]: User } }
const conflict: Handler = () => {
  throw new HttpError(CONFLICT, 'x', { headers: { [CHALLENGE_HEADER]: 'Basic' } })
}

class Taken extends Error {}

const AppError = t.Object({ code: t.String(), message: t.String() })
const DEBUG = { debug: 'internal detail' }
const base = (failure: Failure): { code: string; message: string } => ({ code: failure.code, message: failure.message })
// A format that breaks its own schema: for one status only, or for every status.
const breaksFor404: ErrorBody<typeof AppError> = { schema: AppError, format: (failure) => ({ ...base(failure), ...(failure.status === NOT_FOUND ? DEBUG : {}) }) }
const alwaysBreaks: ErrorBody<typeof AppError> = { schema: AppError, format: (failure) => ({ ...base(failure), ...DEBUG }) }

interface Recorded { message: string; fields: Fields | undefined }

const silent = createLogger({ level: 'silent' })

function recordingLogger(lines: Recorded[]): Logger {
  const logger: Logger = { ...silent, error: (message, fields) => { lines.push({ message, fields }) }, child: () => logger }
  return logger
}

function appWith(meta: RouteMeta, handler: Handler, options: KovexOptions = {}): Kovex {
  return new Kovex({ logger: silent, handleSignals: false, ...options }).route(HttpMethod.GET, '/users/:id', handler, meta)
}

async function get(app: Kovex, headers: Record<string, string> = {}): Promise<RecordingResponder> {
  const responder = new RecordingResponder()
  await app.handler()(rawRequest({ method: HttpMethod.GET, target: '/users/7', headers }), responder)
  return responder
}

const codeOf = (res: RecordingResponder): string => String(JSON.parse(String(res.body)).code)
const throws = (status: number): Handler => () => {
  throw new HttpError(status, 'x')
}

test('an HttpError with a status the route does not declare is a 500 with the violation code', async () => {
  const lines: Recorded[] = []
  const res = await get(appWith(withContract, conflict, { logger: recordingLogger(lines) }))
  assert.equal(res.status, INTERNAL)
  assert.equal(codeOf(res), ErrorCode.ResponseContractViolated)
  assert.equal(CHALLENGE_HEADER in res.headers, false)
  const violation = lines.find((line) => line.message === LogEvent.ResponseInvalid)
  assert.deepEqual(violation?.fields, { route: 'GET /users/:id', status: CONFLICT, paths: [] })
})

test('the same throw on a route without a contract keeps its status', async () => {
  const res = await get(appWith({}, conflict))
  assert.equal(res.status, CONFLICT)
  assert.equal(res.headers[CHALLENGE_HEADER], 'Basic')
})

test('a status declared by an entry, by a plugin or in the response map is sent', async () => {
  const byEntry = appWith({ ...withContract, errors: [{ status: CONFLICT, when: Taken }] }, throws(CONFLICT))
  assert.equal((await get(byEntry)).status, CONFLICT)

  const byPlugin = appWith(withContract, throws(TOO_MANY))
  byPlugin.declareError({ status: TOO_MANY })
  assert.equal((await get(byPlugin)).status, TOO_MANY)

  const byAppEntry = appWith(withContract, throws(GONE), { errors: [{ status: GONE, when: Taken }] })
  assert.equal((await get(byAppEntry)).status, GONE)
})

test('an error status that is a key of the response map is sent', async () => {
  const app = new Kovex({ logger: silent, handleSignals: false })
  const { schema } = app.errorContract().body
  app.route(HttpMethod.GET, '/users/:id', throws(NOT_FOUND), { response: { [OK]: User, [NOT_FOUND]: schema } })
  assert.equal((await get(app)).status, NOT_FOUND)
})

test('a route that declares only errors refuses a status outside them', async () => {
  const res = await get(appWith({ errors: [{ status: GONE, when: TypeError }] }, throws(CONFLICT)))
  assert.equal(res.status, INTERNAL)
  assert.equal(codeOf(res), ErrorCode.ResponseContractViolated)
})

test('an unhandled exception stays a plain 500 on a route with a contract', async () => {
  const res = await get(appWith(withContract, () => { throw new Error('boom') }))
  assert.equal(res.status, INTERNAL)
  assert.equal(codeOf(res), ErrorCode.InternalError)
})

test('an error body that breaks the app error schema is replaced by the violation 500', async () => {
  const lines: Recorded[] = []
  const res = await get(appWith({}, throws(NOT_FOUND), { errorBody: breaksFor404, logger: recordingLogger(lines) }))
  assert.equal(res.status, INTERNAL)
  assert.deepEqual(JSON.parse(String(res.body)), { code: ErrorCode.ResponseContractViolated, message: 'Internal Server Error' })
  const violation = lines.find((line) => line.message === LogEvent.ResponseInvalid)
  assert.deepEqual(violation?.fields, { route: 'GET /users/:id', status: NOT_FOUND, paths: ['/debug'] })
})

test('an error body that breaks the schema is checked where no route matched too', async () => {
  const app = new Kovex({ logger: silent, handleSignals: false, errorBody: breaksFor404 })
  const responder = new RecordingResponder()
  await app.handler()(rawRequest({ method: HttpMethod.GET, target: '/nowhere' }), responder)
  assert.equal(responder.status, INTERNAL)
  assert.equal(codeOf(responder), ErrorCode.ResponseContractViolated)
})

test('when the violation 500 breaks the schema too, the reply is a 500 with no body', async () => {
  const res = await get(appWith({}, throws(NOT_FOUND), { errorBody: alwaysBreaks }))
  assert.equal(res.status, INTERNAL)
  assert.equal(res.body, null)
})

test('a contract violation by the handler whose 500 breaks the schema is a 500 with no body', async () => {
  const res = await get(appWith(withContract, () => ({ id: 7 }), { errorBody: alwaysBreaks }))
  assert.equal(res.status, INTERNAL)
  assert.equal(res.body, null)
})

test('strip and off do not check error replies', async () => {
  for (const responses of [ResponseMode.Strip, ResponseMode.Off]) {
    assert.equal((await get(appWith(withContract, conflict, { responses }))).status, CONFLICT)
    const broken = await get(appWith({}, throws(NOT_FOUND), { responses, errorBody: breaksFor404 }))
    assert.equal(broken.status, NOT_FOUND)
    assert.equal(JSON.parse(String(broken.body)).debug, DEBUG.debug)
  }
})

test('a browser Accept still gets the status with an empty body', async () => {
  const declared = await get(appWith({ ...withContract, errors: [{ status: CONFLICT, when: Taken }] }, throws(CONFLICT)), { accept: HTML })
  assert.equal(declared.status, CONFLICT)
  assert.equal(declared.body, null)
  const undeclared = await get(appWith(withContract, throws(CONFLICT)), { accept: HTML })
  assert.equal(undeclared.status, INTERNAL)
  assert.equal(undeclared.body, null)
})

test('a spec shared by two routes is held to the statuses of each route, whichever is asked first', async () => {
  for (const order of [['/a', '/b'], ['/b', '/a']] as const) {
    const app = new Kovex({ logger: silent, handleSignals: false })
    app.declareError({ status: CONFLICT, appliesTo: (listed) => listed.pattern === '/b' })
    app.route(HttpMethod.GET, '/a', conflict, withContract).route(HttpMethod.GET, '/b', conflict, withContract)
    const statuses: Record<string, number | undefined> = {}
    for (const target of order) {
      const responder = new RecordingResponder()
      await app.handler()(rawRequest({ method: HttpMethod.GET, target }), responder)
      statuses[target] = responder.status
    }
    assert.deepEqual(statuses, { '/a': INTERNAL, '/b': CONFLICT })
  }
})
