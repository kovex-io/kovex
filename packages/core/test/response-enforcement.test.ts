import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { Type as t } from 'typebox'
import { Kovex, type KovexOptions } from '../src/app/app.ts'
import { ResponseMode } from '../src/app/contract/contract-guard.ts'
import type { Handler } from '../src/context/ctx.ts'
import { Reply } from '../src/context/reply.ts'
import { Empty, route, type RouteMeta } from '../src/routing/spec.ts'
import { ErrorCode } from '../src/support/errors/error-code.ts'
import { HttpHeader } from '../src/support/http/http-header.ts'
import { HttpMethod } from '../src/support/http/http-method.ts'
import { ContentType } from '../src/support/http/media-type.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { createLogger, type Fields, type Logger } from '../src/support/logging/logger.ts'
import { rawRequest, RecordingResponder } from './helpers/raw-http.ts'
import { ofWrongType } from '../../../test-support/values.ts'

const OK = 200
const CREATED = 201
const ACCEPTED = 202
const NO_CONTENT = 204
const PARTIAL = 206
const NOT_FOUND = 404
const TEAPOT = 418
const INTERNAL = 500
const SECRET = 'hunter2-secret-value'
const MODES = [ResponseMode.Enforce, ResponseMode.Strip, ResponseMode.Off] as const

const User = t.Object({ id: t.String(), nick: t.Optional(t.String()) })
const Problem = t.Object({ code: t.String() })
const oneUser = { response: { [OK]: User, [NOT_FOUND]: Problem } }

class Brewing extends Error {}

interface Recorded { level: string; message: string; fields: Fields | undefined }

const silent = createLogger({ level: 'silent' })

function recordingLogger(lines: Recorded[]): Logger {
  const record = (level: string) => (message: string, fields?: Fields): void => { lines.push({ level, message, fields }) }
  const logger: Logger = { ...silent, debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error'), child: () => logger }
  return logger
}

const newApp = (options: KovexOptions = {}): Kovex => new Kovex({ logger: silent, handleSignals: false, ...options })

// The handlers here break their contract on purpose, which a typed verb would refuse to compile.
function appWith(meta: RouteMeta, handler: Handler, options: KovexOptions = {}): Kovex {
  return newApp(options).route(HttpMethod.GET, '/users/:id', handler, meta)
}

async function get(app: Kovex): Promise<RecordingResponder> {
  const responder = new RecordingResponder()
  await app.handler()(rawRequest({ method: HttpMethod.GET, target: '/users/7' }), responder)
  return responder
}

const codeOf = (res: RecordingResponder): string => String(JSON.parse(String(res.body)).code)

function assertViolation(res: RecordingResponder): void {
  assert.equal(res.status, INTERNAL)
  assert.equal(codeOf(res), ErrorCode.ResponseContractViolated)
}

describe('responses: enforce (the default)', () => {
  test('by default an extra field is a 500 and never reaches the client', async () => {
    const res = await get(appWith(oneUser, () => ({ id: '7', passwordHash: SECRET })))
    assertViolation(res)
    assert.equal(String(res.body).includes(SECRET), false)
  })

  test('a reply that matches is sent as the handler returned it', async () => {
    const res = await get(appWith(oneUser, () => ({ id: '7', nick: 'n' })))
    assert.equal(res.status, OK)
    assert.equal(String(res.body), '{"id":"7","nick":"n"}')
  })

  test('a missing field and a wrong type are 500s', async () => {
    assertViolation(await get(appWith(oneUser, () => ({ nick: 'n' }))))
    assertViolation(await get(appWith(oneUser, () => ({ id: 7 }))))
  })

  test('a ctx.reply body is checked against the schema of its status', async () => {
    assertViolation(await get(appWith(oneUser, (ctx) => ctx.reply(NOT_FOUND, { id: '7' }))))
    const res = await get(appWith(oneUser, (ctx) => ctx.reply(NOT_FOUND, { code: 'USER_NOT_FOUND' })))
    assert.equal(res.status, NOT_FOUND)
    assert.equal(String(res.body), '{"code":"USER_NOT_FOUND"}')
  })

  test('ctx.reply with an undeclared status is a 500', async () => {
    assertViolation(await get(appWith(oneUser, (ctx) => ctx.reply(ACCEPTED, { id: '7' }))))
  })

  test('Empty: nothing returned is sent with the declared status and no body; a value is a 500', async () => {
    const removed = { response: { [NO_CONTENT]: Empty } }
    const res = await get(appWith(removed, () => undefined))
    assert.equal(res.status, NO_CONTENT)
    assert.equal(res.body, null)
    assertViolation(await get(appWith(removed, () => ({ id: '7' }))))
    assertViolation(await get(appWith(removed, (ctx) => ctx.reply(NO_CONTENT, { id: '7' }))))
  })

  test('Empty on 202: ctx.reply without a body is sent with 202 and no body', async () => {
    const res = await get(appWith({ response: { [CREATED]: User, [ACCEPTED]: Empty } }, (ctx) => ctx.reply(ACCEPTED)))
    assert.equal(res.status, ACCEPTED)
    assert.equal(res.body, null)
  })

  test('nothing returned where a body is declared is a 500', async () => {
    assertViolation(await get(appWith(oneUser, () => undefined)))
    assertViolation(await get(appWith(oneUser, () => null)))
  })

  test('null is a body where the schema allows null', async () => {
    const res = await get(appWith({ response: { [OK]: t.Union([User, t.Null()]) } }, () => null))
    assert.equal(res.status, OK)
    assert.equal(String(res.body), 'null')
  })

  test('a returned Reply is held to the statuses of the route, error statuses included', async () => {
    const teapot = (): Reply => new Reply(TEAPOT, {}, 'short and stout')
    assertViolation(await get(appWith(oneUser, teapot)))
    const declared = await get(appWith(oneUser, () => new Reply(NOT_FOUND, {}, null)))
    assert.equal(declared.status, NOT_FOUND)
    const byEntry = await get(appWith({ ...oneUser, errors: [{ status: TEAPOT, when: Brewing, code: 'BREWING' }] }, teapot))
    assert.equal(byEntry.status, TEAPOT)
    assert.equal((await get(appWith(oneUser, teapot, { responses: ResponseMode.Strip }))).status, TEAPOT)
  })

  test('a plain return on a route with several 2xx is a 500', async () => {
    assertViolation(await get(appWith({ response: { [CREATED]: User, [ACCEPTED]: Empty } }, () => ({ id: '7' }))))
  })

  test('an undeclared key whose value is undefined is sent', async () => {
    const res = await get(appWith(oneUser, () => ({ id: '7', passwordHash: undefined, nick: undefined })))
    assert.equal(res.status, OK)
    assert.equal(String(res.body), '{"id":"7"}')
  })

  test('a Date where the schema says string is a 500', async () => {
    assertViolation(await get(appWith(oneUser, () => ({ id: new Date(0) }))))
  })

  test('the violation is logged with the route, the status and the paths, and no value', async () => {
    const lines: Recorded[] = []
    await get(appWith(oneUser, () => ({ id: '7', passwordHash: SECRET }), { logger: recordingLogger(lines) }))
    const logged = lines.filter((line) => line.message === LogEvent.ResponseInvalid)
    assert.equal(logged.length, 1)
    assert.equal(logged[0]?.level, 'error')
    assert.deepEqual(logged[0]?.fields, { route: 'GET /users/:id', status: OK, paths: ['/passwordHash'] })
    assert.equal(JSON.stringify(lines.map((line) => line.fields?.['err'] === undefined ? line : line.message)).includes(SECRET), false)
  })

  test('a nested violation is logged by its path', async () => {
    const lines: Recorded[] = []
    const Page = { response: { [OK]: t.Object({ items: t.Array(User) }) } }
    await get(appWith(Page, () => ({ items: [{ id: '1' }, { id: 2, hidden: SECRET }] }), { logger: recordingLogger(lines) }))
    const logged = lines.find((line) => line.message === LogEvent.ResponseInvalid)
    assert.deepEqual(logged?.fields, { route: 'GET /users/:id', status: OK, paths: ['/items/1/hidden', '/items/1/id'] })
  })

  test('a returned stream on a declared status is sent; on an undeclared status below 400 it is a 500', async () => {
    const sent = await get(appWith(oneUser, (ctx) => ctx.stream(Readable.from([Buffer.from('x')]))))
    assert.equal(sent.status, OK)
    assert.equal(sent.body instanceof Readable, true)
    assertViolation(await get(appWith(oneUser, (ctx) => ctx.stream(Readable.from([Buffer.from('x')]), { status: PARTIAL }))))
  })

  test('a route without a response map is not checked', async () => {
    const res = await get(appWith({ summary: 'free' }, (ctx) => ctx.reply(ACCEPTED, { anything: SECRET })))
    assert.equal(res.status, ACCEPTED)
    assert.equal(String(res.body).includes(SECRET), true)
  })

  test('a route with errors but no response keeps 200 and 204', async () => {
    class Missing extends Error {}
    const meta = route({ errors: [{ status: NOT_FOUND, when: Missing, code: 'MISSING' }] })
    assert.equal((await get(appWith(meta, () => ({ any: 1 })))).status, OK)
    assert.equal((await get(appWith(meta, () => undefined))).status, NO_CONTENT)
  })
})

describe('responses: every mode', () => {
  for (const responses of MODES) {
    test(`${responses}: a route declaring 201 sends a plain return with 201`, async () => {
      const res = await get(appWith({ response: { [CREATED]: User } }, () => ({ id: '7' }), { responses }))
      assert.equal(res.status, CREATED)
      assert.equal(String(res.body), '{"id":"7"}')
    })

    test(`${responses}: a route declaring an Empty 202 sends nothing returned with 202`, async () => {
      const res = await get(appWith({ response: { [ACCEPTED]: Empty } }, () => undefined, { responses }))
      assert.equal(res.status, ACCEPTED)
      assert.equal(res.body, null)
    })
  }
})

describe('responses: strip and off', () => {
  test('strip removes the extra field and sends a wrong type', async () => {
    const extra = await get(appWith(oneUser, () => ({ id: '7', passwordHash: SECRET }), { responses: ResponseMode.Strip }))
    assert.equal(extra.status, OK)
    assert.equal(String(extra.body), '{"id":"7"}')
    const wrong = await get(appWith(oneUser, () => ({ id: 7 }), { responses: ResponseMode.Strip }))
    assert.equal(String(wrong.body), '{"id":7}')
  })

  test('strip does not change the value the handler returned', async () => {
    const value = { id: '7', passwordHash: SECRET }
    await get(appWith(oneUser, () => value, { responses: ResponseMode.Strip }))
    assert.deepEqual(value, { id: '7', passwordHash: SECRET })
  })

  test('strip mode does not change the object the handler returned', async () => {
    class Account { id = '7'; passwordHash = SECRET }
    const account = new Account()
    const res = await get(appWith({ response: { [OK]: t.Object({ account: User }) } }, () => ({ account }), { responses: ResponseMode.Strip }))
    assert.equal(String(res.body), '{"account":{"id":"7"}}')
    assert.equal(account.passwordHash, SECRET)
  })

  test('strip sends what toJSON returns for an instance and does not leak the fields it hides', async () => {
    class Member { id = '7'; passwordHash = SECRET; toJSON(): { id: string } { return { id: this.id } } }
    const res = await get(appWith({ response: { [OK]: t.Object({ user: t.Unknown() }) } }, () => ({ user: new Member() }), { responses: ResponseMode.Strip }))
    assert.equal(String(res.body), '{"user":{"id":"7"}}')
    assert.ok(!String(res.body).includes(SECRET))
  })

  test('strip sends the value toJSON returns when it is not an object as JSON, as off mode does', async () => {
    class Money { cents = 150; toJSON(): string { return '1.50' } }
    const strip = await get(appWith({ response: { [OK]: t.String() } }, () => new Money(), { responses: ResponseMode.Strip }))
    const off = await get(appWith({ response: { [OK]: t.String() } }, () => new Money(), { responses: ResponseMode.Off }))
    assert.equal(strip.headers[HttpHeader.ContentType], ContentType.Json)
    assert.equal(String(strip.body), '"1.50"')
    assert.equal(strip.headers[HttpHeader.ContentType], off.headers[HttpHeader.ContentType])
    assert.equal(String(strip.body), String(off.body))
  })

  test('strip sends a Date under a string schema as a JSON string, as off mode does', async () => {
    const strip = await get(appWith({ response: { [OK]: t.String() } }, () => new Date(0), { responses: ResponseMode.Strip }))
    const off = await get(appWith({ response: { [OK]: t.String() } }, () => new Date(0), { responses: ResponseMode.Off }))
    assert.equal(strip.headers[HttpHeader.ContentType], ContentType.Json)
    assert.equal(String(strip.body), '"1970-01-01T00:00:00.000Z"')
    assert.equal(String(strip.body), String(off.body))
  })

  test('strip calls toJSON once, so a toJSON that returns the instance is sent as off mode sends it', async () => {
    class Echo { id = '1'; toJSON(): this { return this } }
    const res = await get(appWith({ response: { [OK]: t.Object({ r: t.Unknown() }) } }, () => ({ r: new Echo() }), { responses: ResponseMode.Strip }))
    assert.equal(res.status, OK)
    assert.equal(String(res.body), '{"r":{"id":"1"}}')
  })

  describe('a toJSON that returns an instance with its own toJSON', () => {
    class User { id = '7'; passwordHash = SECRET; toJSON(): { id: string } { return { id: this.id } } }
    class WrapInst { toJSON(): User { return new User() } }
    const schema = { response: { [OK]: t.Unknown() } }

    test('strip hides what the nested toJSON hides and leaves the handler value alone', async () => {
      const user = new User()
      class Wrap { toJSON(): User { return user } }
      const res = await get(appWith(schema, () => new Wrap(), { responses: ResponseMode.Strip }))
      assert.equal(String(res.body), '{"id":"7"}')
      assert.ok(!String(res.body).includes(SECRET))
      assert.equal(user.passwordHash, SECRET)
    })

    test('strip hides it two levels down, in an array and in an object', async () => {
      for (const value of [[new WrapInst()], { a: new WrapInst() }]) {
        const res = await get(appWith(schema, () => value, { responses: ResponseMode.Strip }))
        assert.ok(!String(res.body).includes(SECRET))
      }
    })
  })

  test('strip sends a boxed string as off mode does', async () => {
    const strip = await get(appWith({ response: { [OK]: t.String() } }, () => new String('hi'), { responses: ResponseMode.Strip }))
    const off = await get(appWith({ response: { [OK]: t.String() } }, () => new String('hi'), { responses: ResponseMode.Off }))
    assert.equal(String(strip.body), String(off.body))
  })

  test('strip answers 500 for linked instances like off mode and does not overflow the stack', async () => {
    class Node { id = '1'; child?: Node; parent?: Node }
    const parent = new Node()
    const child = new Node()
    parent.child = child
    child.parent = parent
    const lines: Recorded[] = []
    const res = await get(appWith({ response: { [OK]: t.Object({ id: t.String() }) } }, () => parent, { responses: ResponseMode.Strip, logger: recordingLogger(lines) }))
    assert.equal(res.status, INTERNAL)
    const logged = lines.map((line) => String(line.fields?.err)).join()
    assert.match(logged, /TypeError.*refers to itself/)
  })

  test('strip copies an object that is referenced twice without a cycle', async () => {
    const shared = { id: '1' }
    const res = await get(appWith({ response: { [OK]: t.Object({ a: User, b: User }) } }, () => ({ a: shared, b: shared }), { responses: ResponseMode.Strip }))
    assert.equal(String(res.body), '{"a":{"id":"1"},"b":{"id":"1"}}')
  })

  test('strip sends a Date as an ISO string', async () => {
    const res = await get(appWith(oneUser, () => ({ id: new Date(0), extra: 1 }), { responses: ResponseMode.Strip }))
    assert.equal(String(res.body), '{"id":"1970-01-01T00:00:00.000Z"}')
  })

  test('strip and off send an undeclared status and a plain return on several 2xx', async () => {
    for (const responses of [ResponseMode.Strip, ResponseMode.Off]) {
      const undeclared = await get(appWith(oneUser, (ctx) => ctx.reply(ACCEPTED, { id: '7' }), { responses }))
      assert.equal(undeclared.status, ACCEPTED)
      const several = await get(appWith({ response: { [CREATED]: User, [ACCEPTED]: Empty } }, () => ({ id: '7' }), { responses }))
      assert.equal(several.status, OK)
    }
  })

  test('off sends everything', async () => {
    const res = await get(appWith(oneUser, () => ({ id: 7, passwordHash: SECRET }), { responses: ResponseMode.Off }))
    assert.equal(res.status, OK)
    assert.equal(String(res.body), `{"id":7,"passwordHash":"${SECRET}"}`)
  })
})

test('a responses value the app does not know is refused when the app is made, with the values it accepts', () => {
  assert.throws(() => newApp({ responses: ofWrongType('check') }), (err: Error) => {
    assert.ok(err instanceof TypeError)
    assert.match(err.message, /responses.*"check".*enforce.*strip.*off/)
    return true
  })
})
