import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex, ErrorCode, HttpHeader, HttpStatus, MediaType, createLogger } from '../src/index.ts'
import { inject } from '../src/testing/index.ts'
import { ContentNegotiation, jsonCodec } from '../src/plugins/content-negotiation/index.ts'
import { FORM_CSRF_FIELD, multipartCodec, type MultipartOptions } from '../src/plugins/forms/index.ts'
import { formField } from '../src/plugins/forms/form-field.ts'
import { MAX_HEADER_PARAMETERS, MultipartDefaults } from '../src/plugins/forms/form-limits.ts'
import { record, records, text } from '../../../test-support/values.ts'
import { BOUNDARY, filePart, multipartBody, multipartHeaders, textPart, type PartInit } from './helpers/multipart.ts'

const MAX_BOUNDARY_LENGTH = 70
const SCALING_BODY_BYTES = 5 * 1024 * 1024
const SCALING_BOUND_MS = 1000
const ABSENT_FIELD = 'absent'
const SMALL_LIMIT = 2
const OCTET_STREAM = 'application/octet-stream'

function uploadApp(options?: MultipartOptions): Kovex {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(ContentNegotiation, { codecs: [jsonCodec, multipartCodec(options)] })
  app.post('/echo', (ctx) => ({
    plain: Object.getPrototypeOf(ctx.body) === null,
    body: Object.fromEntries(Object.entries(record(ctx.body)).map(([key, value]) => [key, summary(value)]))
  }))
  return app
}

type Summary = string | readonly Summary[] | Readonly<Record<string, string | number>>

function summary(value: unknown): Summary {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(summary)
  const file = record(value)
  return { filename: text(file.filename), contentType: text(file.contentType), size: Number(file.size), text: Buffer.isBuffer(file.data) ? file.data.toString('utf8') : '' }
}

async function post(body: Buffer, headers: Record<string, string> = multipartHeaders(), options?: MultipartOptions) {
  return inject(uploadApp(options), { method: 'POST', path: '/echo', headers, body })
}

async function bodyOf(parts: readonly PartInit[], options?: MultipartOptions): Promise<Record<string, unknown>> {
  const response = await post(multipartBody(parts), multipartHeaders(), options)
  assert.equal(response.status, HttpStatus.OK, response.text())
  return record(record(response.json()).body)
}

test('a multipart body gives text fields as strings and files as UploadedFile', async () => {
  const body = await bodyOf([textPart('title', 'Hello'), filePart('avatar', 'me.png', 'PNGDATA', 'image/png')])
  assert.deepEqual(body, { title: 'Hello', avatar: { filename: 'me.png', contentType: 'image/png', size: 7, text: 'PNGDATA' } })
})

test('the parsed body is a null-prototype object', async () => {
  const response = await post(multipartBody([textPart('a', '1')]))
  assert.equal(record(response.json()).plain, true)
})

test("a file's data is a view into the request body, not a copy", () => {
  const rawBody = multipartBody([textPart('a', '1'), filePart('one', 'a.bin', 'AAAA'), filePart('two', 'b.bin', 'BBBB')])
  const parsed = record(multipartCodec().parse(rawBody, `${MediaType.Multipart}; boundary=${BOUNDARY}`))
  for (const key of ['one', 'two']) {
    const file = record(parsed[key])
    assert.ok(Buffer.isBuffer(file.data))
    assert.equal(file.data.buffer, rawBody.buffer)
  }
})

test('a UTF-8 filename is read as UTF-8', async () => {
  const body = await bodyOf([filePart('cv', 'résumé.pdf', 'x')])
  assert.equal(record(body.cv).filename, 'résumé.pdf')
})

for (const [sent, kept] of [['../../etc/passwd', 'passwd'], ['C:\\x\\a.png', 'a.png'], ['dir/sub\\c.txt', 'c.txt'], ['/abs/path/d.txt', 'd.txt']]) {
  test(`the filename ${sent} is kept as ${kept}`, async () => {
    const body = await bodyOf([filePart('f', sent ?? '', 'x')])
    assert.equal(record(body.f).filename, kept)
  })
}

for (const dots of ['..', '.', 'a/..', '..\\..']) {
  test(`the filename ${dots} is refused with a 400`, async () => {
    const response = await post(multipartBody([filePart('f', dots, 'x')]))
    assert.equal(response.status, HttpStatus.BadRequest)
  })
}

const HOSTILE_FILENAMES: readonly [string, string][] = [
  ['CR LF', 'a\r\nX-Injected: 1\r\n\r\nb.txt'],
  ['a bare LF', 'a\nb.txt'],
  ['a bare CR', 'a\rb.txt'],
  ['a NUL', 'a\u0000b.txt'],
  ['an unterminated quote', 'a"b.txt']
]
for (const [label, filename] of HOSTILE_FILENAMES) {
  test(`a filename with ${label} is a 400 and is not echoed`, async () => {
    const response = await post(multipartBody([filePart('f', filename, 'x')]))
    assert.equal(response.status, HttpStatus.BadRequest)
    assert.equal(record(response.json()).code, ErrorCode.MalformedBody)
    assert.equal(response.text().includes('b.txt'), false)
  })
}

const EMPTY_PARAMETERS = 8000
const PARAMETER_BOUND_MS = 200

test('a header with thousands of empty parameters is a 400 and costs little', async () => {
  const hostile: PartInit = { disposition: `form-data; name="a"${';'.repeat(EMPTY_PARAMETERS)}`, content: '1' }
  const started = performance.now()
  const response = await post(multipartBody([hostile]))
  assert.equal(response.status, HttpStatus.BadRequest)
  assert.equal(record(response.json()).code, ErrorCode.MalformedBody)
  assert.ok(performance.now() - started < PARAMETER_BOUND_MS)
})

test('a part header at the parameter cap is accepted and one over it is a 400', async () => {
  const withParameters = (count: number): PartInit => ({ disposition: `form-data; name="a"${Array.from({ length: count - 1 }, (_, index) => `; x${index}=1`).join('')}`, content: '1' })
  assert.equal((await post(multipartBody([withParameters(MAX_HEADER_PARAMETERS)]))).status, HttpStatus.OK)
  assert.equal((await post(multipartBody([withParameters(MAX_HEADER_PARAMETERS + 1)]))).status, HttpStatus.BadRequest)
})

for (const [label, filename] of [['a trailing slash', 'a/'], ['a trailing slash after a directory', 'a/b/'], ['a bare slash', '/']] as const) {
  test(`a filename that is ${label} leaves no name and is a 400`, async () => {
    assert.equal((await post(multipartBody([filePart('f', filename, 'x')]))).status, HttpStatus.BadRequest)
  })
}

test('an empty filename on a part with content is a 400', async () => {
  assert.equal((await post(multipartBody([filePart('f', '', 'x')]))).status, HttpStatus.BadRequest)
})

for (const [label, filename] of [['a right-to-left override', 'photo\u202Egpj.exe'], ['a bidi isolate', 'a\u2066b.txt'], ['a C1 control', 'a\u0085b.txt'], ['a bidi embedding', 'a\u202Ab.txt']] as const) {
  test(`a filename with ${label} is a 400 and is not echoed`, async () => {
    const response = await post(multipartBody([filePart('f', filename, 'x')]))
    assert.equal(response.status, HttpStatus.BadRequest)
    assert.equal(response.text().includes('exe'), false)
    assert.equal(response.text().includes('b.txt'), false)
  })
}

test('text after a closing quote is another parameter and never extends the filename', async () => {
  const body = await bodyOf([filePart('f', 'a" ; x=1 "b.txt', 'x')])
  assert.equal(record(body.f).filename, 'a')
})

test('an escaped quote in a filename is kept as a quote', async () => {
  const body = await bodyOf([filePart('f', 'a\\"b.txt', 'x')])
  assert.equal(record(body.f).filename, 'a"b.txt')
})

test('a part content type with a control character is a 400', async () => {
  const response = await post(multipartBody([filePart('f', 'a.bin', 'x', 'text/plain\nX-Injected: 1')]))
  assert.equal(response.status, HttpStatus.BadRequest)
})

test('a part without a content type is application/octet-stream', async () => {
  const body = await bodyOf([filePart('f', 'a.bin', 'x')])
  assert.equal(record(body.f).contentType, OCTET_STREAM)
})

test('a missing boundary is a 400', async () => {
  const response = await post(multipartBody([textPart('a', '1')]), { [HttpHeader.ContentType]: MediaType.Multipart })
  assert.equal(response.status, HttpStatus.BadRequest)
})

for (const [label, boundary] of [['empty', ''], ['71 characters', 'b'.repeat(MAX_BOUNDARY_LENGTH + 1)], ['10 KiB', 'b'.repeat(10 * 1024)]]) {
  test(`a boundary of ${label} is a 400`, async () => {
    const response = await post(multipartBody([textPart('a', '1')], boundary), multipartHeaders(boundary))
    assert.equal(response.status, HttpStatus.BadRequest)
  })
}

test('a boundary of 70 characters is accepted', async () => {
  const boundary = 'b'.repeat(MAX_BOUNDARY_LENGTH)
  const response = await post(multipartBody([textPart('a', '1')], boundary), multipartHeaders(boundary))
  assert.equal(response.status, HttpStatus.OK)
})

test('a quoted boundary is accepted', async () => {
  const headers = { [HttpHeader.ContentType]: `${MediaType.Multipart}; boundary="${BOUNDARY}"` }
  assert.equal((await post(multipartBody([textPart('a', '1')]), headers)).status, HttpStatus.OK)
})

test('a body without its closing delimiter is a 400', async () => {
  const response = await post(multipartBody([textPart('a', '1')], BOUNDARY, false))
  assert.equal(response.status, HttpStatus.BadRequest)
})

test('a body that does not start with the delimiter is a 400', async () => {
  assert.equal((await post(Buffer.from('garbage'))).status, HttpStatus.BadRequest)
})

test('bytes after a delimiter other than a line break or the closing dashes are a 400', async () => {
  assert.equal((await post(Buffer.from(`--${BOUNDARY}xx\r\n`))).status, HttpStatus.BadRequest)
})

test('more files than maxFiles is a 400', async () => {
  const parts = [filePart('a', 'a', 'x'), filePart('b', 'b', 'x'), filePart('c', 'c', 'x')]
  assert.equal((await post(multipartBody(parts), multipartHeaders(), { maxFiles: SMALL_LIMIT })).status, HttpStatus.BadRequest)
  assert.equal((await post(multipartBody(parts.slice(0, SMALL_LIMIT)), multipartHeaders(), { maxFiles: SMALL_LIMIT })).status, HttpStatus.OK)
})

test('more fields than maxFields is a 400', async () => {
  const parts = [textPart('a', '1'), textPart('b', '1'), textPart('c', '1')]
  assert.equal((await post(multipartBody(parts), multipartHeaders(), { maxFields: SMALL_LIMIT })).status, HttpStatus.BadRequest)
  assert.equal((await post(multipartBody(parts.slice(0, SMALL_LIMIT)), multipartHeaders(), { maxFields: SMALL_LIMIT })).status, HttpStatus.OK)
})

test('the defaults are 10 files, 1000 fields and 8 KiB of part headers', () => {
  assert.deepEqual(MultipartDefaults, { maxFiles: 10, maxFields: 1000, maxPartHeaderBytes: 8 * 1024 })
})

test('a part header over maxPartHeaderBytes is a 400', async () => {
  const long: PartInit = { disposition: `form-data; name="a"; x="${'y'.repeat(200)}"`, content: '1' }
  assert.equal((await post(multipartBody([long]), multipartHeaders(), { maxPartHeaderBytes: 100 })).status, HttpStatus.BadRequest)
  assert.equal((await post(multipartBody([long]), multipartHeaders(), { maxPartHeaderBytes: 1000 })).status, HttpStatus.OK)
})

test('a part whose headers never end is a 400', async () => {
  const body = Buffer.from(`--${BOUNDARY}\r\nContent-Disposition: form-data; name="a"`)
  assert.equal((await post(body)).status, HttpStatus.BadRequest)
})

test('an empty file input is left out', async () => {
  const body = await bodyOf([filePart('f', '', ''), textPart('a', '1')])
  assert.deepEqual(body, { a: '1' })
})

test('a named empty file is kept with size 0', async () => {
  const body = await bodyOf([filePart('f', 'empty.txt', '')])
  assert.equal(record(body.f).size, 0)
})

test('a part without a name is a 400', async () => {
  const response = await post(multipartBody([{ disposition: 'form-data', content: '1' }]))
  assert.equal(response.status, HttpStatus.BadRequest)
})

test('a part with an empty name is a 400', async () => {
  assert.equal((await post(multipartBody([textPart('', '1')]))).status, HttpStatus.BadRequest)
})

test('a part without headers is a 400', async () => {
  assert.equal((await post(Buffer.from(`--${BOUNDARY}\r\n\r\nx\r\n--${BOUNDARY}--\r\n`))).status, HttpStatus.BadRequest)
})

test('a disposition other than form-data is a 400', async () => {
  assert.equal((await post(multipartBody([{ disposition: 'attachment; name="a"', content: '1' }]))).status, HttpStatus.BadRequest)
})

test('a repeated name parameter is a 400', async () => {
  assert.equal((await post(multipartBody([{ disposition: 'form-data; name="a"; name="b"', content: '1' }]))).status, HttpStatus.BadRequest)
})

test('a repeated name becomes a list in order', async () => {
  const body = await bodyOf([textPart('a', '1'), textPart('a', '2'), filePart('f', 'x', '1'), filePart('f', 'y', '2')])
  assert.deepEqual(body.a, ['1', '2'])
  assert.deepEqual(records(body.f).map((file) => file.filename), ['x', 'y'])
})

for (const key of ['__proto__', 'constructor', 'prototype']) {
  test(`a ${key} field name is a 400 and Object.prototype is untouched`, async () => {
    const response = await post(multipartBody([textPart(key, '1'), textPart('polluted', 'yes')]))
    assert.equal(response.status, HttpStatus.BadRequest)
    assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false)
  })
}

test('the _csrf field is left out of the parsed body, as text and as a file', async () => {
  const body = await bodyOf([textPart('a', '1'), textPart(FORM_CSRF_FIELD, 'token'), filePart(FORM_CSRF_FIELD, 'x', 'y')])
  assert.deepEqual(body, { a: '1' })
})

test('a text part keeps its multi-byte characters and its line breaks', async () => {
  const body = await bodyOf([textPart('note', 'สวัสดี\r\nline two')])
  assert.equal(body.note, 'สวัสดี\r\nline two')
})

test('a file whose content looks like a delimiter prefix is kept whole', async () => {
  const content = `a\r\n--${BOUNDARY.slice(0, -1)}\r\n--x`
  const body = await bodyOf([filePart('f', 'x', content)])
  assert.equal(record(body.f).text, content)
})

test('formField finds _csrf in a multipart body', () => {
  const body = multipartBody([textPart('a', '1'), textPart(FORM_CSRF_FIELD, 'tok'), textPart(FORM_CSRF_FIELD, 'second')])
  assert.equal(formField(body, `${MediaType.Multipart}; boundary=${BOUNDARY}`, FORM_CSRF_FIELD), 'tok')
})

test('formField gives undefined when the field is absent from a multipart body', () => {
  const body = multipartBody([textPart('a', '1')])
  assert.equal(formField(body, `${MediaType.Multipart}; boundary=${BOUNDARY}`, FORM_CSRF_FIELD), undefined)
})

test('formField gives undefined when the first part with that name is a file', () => {
  const body = multipartBody([filePart(FORM_CSRF_FIELD, 'x', 'tok'), textPart(FORM_CSRF_FIELD, 'tok')])
  assert.equal(formField(body, `${MediaType.Multipart}; boundary=${BOUNDARY}`, FORM_CSRF_FIELD), undefined)
})

test('formField gives undefined for a malformed multipart body and for a missing boundary', () => {
  const malformed = Buffer.from('garbage')
  assert.equal(formField(malformed, `${MediaType.Multipart}; boundary=${BOUNDARY}`, FORM_CSRF_FIELD), undefined)
  assert.equal(formField(multipartBody([textPart(FORM_CSRF_FIELD, 't')]), MediaType.Multipart, FORM_CSRF_FIELD), undefined)
})

test('formField stops at the matching part, so a later malformed part is never read', () => {
  const body = Buffer.concat([multipartBody([textPart(FORM_CSRF_FIELD, 'tok')], BOUNDARY, false), Buffer.from(`--${BOUNDARY}\r\ntrailing garbage`)])
  assert.equal(formField(body, `${MediaType.Multipart}; boundary=${BOUNDARY}`, FORM_CSRF_FIELD), 'tok')
})

test('a large file is split without quadratic work', () => {
  const partial = `\r\n--${BOUNDARY.slice(0, -1)}`
  const content = Buffer.from(partial.repeat(SCALING_BODY_BYTES / partial.length))
  const body = multipartBody([filePart('f', 'big', content)])
  const started = performance.now()
  assert.equal(formField(body, `${MediaType.Multipart}; boundary=${BOUNDARY}`, ABSENT_FIELD), undefined)
  const file = record(record(multipartCodec().parse(body, `${MediaType.Multipart}; boundary=${BOUNDARY}`)).f)
  assert.equal(file.size, content.length)
  assert.ok(performance.now() - started < SCALING_BOUND_MS)
})

test('many small parts are parsed in linear time', () => {
  const parts = Array.from({ length: 20_000 }, (_, index) => textPart(`k${index}`, '1'))
  const body = multipartBody(parts)
  const started = performance.now()
  const parsed = record(multipartCodec({ maxFields: parts.length }).parse(body, `${MediaType.Multipart}; boundary=${BOUNDARY}`))
  assert.equal(Object.keys(parsed).length, parts.length)
  assert.ok(performance.now() - started < SCALING_BOUND_MS)
})

test('a limit that is not a positive integer is refused', () => {
  for (const key of ['maxFiles', 'maxFields', 'maxPartHeaderBytes'] as const) {
    for (const bad of [0, -1, 1.5, Number.NaN]) assert.throws(() => multipartCodec({ [key]: bad }), RangeError)
  }
})

test('the codec declares multipart/form-data and text values', () => {
  const codec = multipartCodec()
  assert.equal(codec.contentType, MediaType.Multipart)
  assert.equal(codec.textValues, true)
})
