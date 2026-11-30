import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Type } from 'typebox'
import { Kovex, ErrorCode, HttpHeader, HttpStatus, MediaType, createLogger } from '../src/index.ts'
import { inject } from '../src/testing/index.ts'
import { ContentNegotiation, jsonCodec } from '../src/plugins/content-negotiation/index.ts'
import { Validation } from '../src/plugins/validation/index.ts'
import { FORM_CSRF_FIELD, FormDefaults, formCodec } from '../src/plugins/forms/index.ts'
import { formField } from '../src/plugins/forms/form-field.ts'
import { record } from '../../../test-support/values.ts'

const FORM_HEADERS = { [HttpHeader.ContentType]: MediaType.Form }
const SCALING_BODY_BYTES = 1024 * 1024
const SCALING_BOUND_MS = 500
const SMALL_LIMIT = 3
const ABSENT_FIELD = 'absent'
const AGE_SCHEMA = Type.Object({ age: Type.Integer() })

function formApp(maxFields?: number): Kovex {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(ContentNegotiation, { codecs: [jsonCodec, formCodec(maxFields === undefined ? undefined : { maxFields })] })
  app.install(Validation, { coerce: true })
  app.post('/echo', (ctx) => ({ body: ctx.body, plain: Object.getPrototypeOf(ctx.body) === null }))
  app.post('/age', { body: AGE_SCHEMA }, (ctx) => ({ age: ctx.body.age, type: typeof ctx.body.age }))
  return app
}

async function post(app: Kovex, body: string, headers: Record<string, string> = FORM_HEADERS) {
  return inject(app, { method: 'POST', path: '/echo', headers, body })
}

test('a urlencoded body becomes an object of strings', async () => {
  const response = await post(formApp(), 'a=1&b=two')
  assert.deepEqual(record(response.json()).body, { a: '1', b: 'two' })
})

test('the parsed body is a null-prototype object', async () => {
  const response = await post(formApp(), 'a=1')
  assert.equal(record(response.json()).plain, true)
})

test('a repeated key becomes a list in order', async () => {
  const response = await post(formApp(), 'a=1&a=2&a=3&b=x')
  assert.deepEqual(record(response.json()).body, { a: ['1', '2', '3'], b: 'x' })
})

test('"+" is a space and percent sequences are decoded', async () => {
  const response = await post(formApp(), 'name=Jo+Doe&city=Krung%20Thep&mark=%E2%9C%93&k%20ey=v')
  assert.deepEqual(record(response.json()).body, { name: 'Jo Doe', city: 'Krung Thep', mark: '✓', 'k ey': 'v' })
})

test('a form content type with a charset parameter is parsed', async () => {
  const response = await post(formApp(), 'a=1', { [HttpHeader.ContentType]: `${MediaType.Form}; charset=UTF-8` })
  assert.deepEqual(record(response.json()).body, { a: '1' })
})

test('a malformed percent sequence is a 400 with code MALFORMED_BODY, without echoing the input', async () => {
  const response = await post(formApp(), 'secret=%E0%A4%A')
  assert.equal(response.status, HttpStatus.BadRequest)
  assert.equal(record(response.json()).code, ErrorCode.MalformedBody)
  assert.equal(response.text().includes('%E0'), false)
})

test('more fields than maxFields is a 400', async () => {
  const response = await post(formApp(SMALL_LIMIT), 'a=1&b=2&c=3&d=4')
  assert.equal(response.status, HttpStatus.BadRequest)
})

test('exactly maxFields fields is accepted', async () => {
  const response = await post(formApp(SMALL_LIMIT), 'a=1&b=2&c=3')
  assert.equal(response.status, HttpStatus.OK)
})

test('the default maxFields is 1000', async () => {
  const within = Array.from({ length: FormDefaults.maxFields }, (_, index) => `k${index}=1`).join('&')
  assert.equal(FormDefaults.maxFields, 1000)
  assert.equal((await post(formApp(), within)).status, HttpStatus.OK)
  assert.equal((await post(formApp(), `${within}&extra=1`)).status, HttpStatus.BadRequest)
})

for (const key of ['__proto__', 'constructor', 'prototype', '%5F%5Fproto%5F%5F']) {
  test(`a ${key} key is a 400 and Object.prototype is untouched`, async () => {
    const response = await post(formApp(), `${key}=1&polluted=yes`)
    assert.equal(response.status, HttpStatus.BadRequest)
    assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false)
    assert.equal(record({}).polluted, undefined)
  })
}

test('the _csrf field is left out of the parsed body', async () => {
  const response = await post(formApp(), `a=1&${FORM_CSRF_FIELD}=token`)
  assert.deepEqual(record(response.json()).body, { a: '1' })
})

test('formField reads one field of a urlencoded body', () => {
  const body = Buffer.from(`a=1&${FORM_CSRF_FIELD}=tok%20en&${FORM_CSRF_FIELD}=second`)
  assert.equal(formField(body, `${MediaType.Form}; charset=utf-8`, FORM_CSRF_FIELD), 'tok en')
})

test('formField gives undefined for a field that is absent', () => {
  assert.equal(formField(Buffer.from('a=1'), MediaType.Form, FORM_CSRF_FIELD), undefined)
})

test('formField gives undefined for a JSON body', () => {
  assert.equal(formField(Buffer.from(`{"${FORM_CSRF_FIELD}":"x"}`), MediaType.Json, FORM_CSRF_FIELD), undefined)
})

test('formField gives undefined when the value cannot be decoded', () => {
  assert.equal(formField(Buffer.from(`${FORM_CSRF_FIELD}=%E0%A4%A`), MediaType.Form, FORM_CSRF_FIELD), undefined)
})

test('a form post validated with coerce reaches the handler with converted values', async () => {
  const response = await inject(formApp(), { method: 'POST', path: '/age', headers: FORM_HEADERS, body: 'age=3' })
  assert.deepEqual(response.json(), { age: 3, type: 'number' })
})

test('a maxFields that is not a positive integer is refused', () => {
  for (const bad of [0, -1, 1.5, Number.NaN]) assert.throws(() => formCodec({ maxFields: bad }), RangeError)
})

for (const unit of ['x&', 'x=1&']) {
  test(`formField scans ${JSON.stringify(unit)} pairs in linear time`, () => {
    const body = Buffer.from(unit.repeat(SCALING_BODY_BYTES / unit.length))
    const started = performance.now()
    assert.equal(formField(body, MediaType.Form, ABSENT_FIELD), undefined)
    assert.ok(performance.now() - started < SCALING_BOUND_MS)
  })
}
