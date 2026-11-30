import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Type } from 'typebox'
import { Compile } from 'typebox/compile'
import { Kovex, ErrorCode, HttpHeader, HttpStatus, MediaType, createLogger } from '../src/index.ts'
import { inject, type InjectResponse } from '../src/testing/index.ts'
import { route } from '../src/routing/spec.ts'
import { ContentNegotiation, jsonCodec } from '../src/plugins/content-negotiation/index.ts'
import { UnknownKeys, Validation } from '../src/plugins/validation/index.ts'
import { UploadDefaults, Uploads, fileField, multipartCodec, type UploadsConfig } from '../src/plugins/forms/index.ts'
import type { RouteListing } from '../src/routing/route-table.ts'
import { record, records } from '../../../test-support/values.ts'
import { Bytes } from '../src/support/text/units.ts'
import { filePart, multipartBody, multipartHeaders, textPart } from './helpers/multipart.ts'

const MAX_BYTES = 10
const THREE_MB = 3 * Bytes.MiB
const LARGE_FILE_BYTES = 12 * Bytes.MiB
const VALIDATION_BOUND_MS = 1000
const SMALL_ROUTE_LIMIT = 64 * Bytes.KiB
const OVER_ROUTE_LIMIT = 200 * Bytes.KiB

interface AppOptions { readonly uploads?: UploadsConfig; readonly unknownKeys?: UnknownKeys }

function uploadApp(options: AppOptions = {}): Kovex {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(Uploads, options.uploads)
  app.install(ContentNegotiation, { codecs: [jsonCodec, multipartCodec()] })
  app.install(Validation, { unknownKeys: options.unknownKeys ?? UnknownKeys.Reject })
  app.post('/avatar', route({ body: Type.Object({ avatar: fileField({ maxBytes: MAX_BYTES }), title: Type.Optional(Type.String()) }) }), (ctx) => ({
    filename: ctx.body.avatar.filename,
    size: ctx.body.avatar.size,
    isBuffer: Buffer.isBuffer(ctx.body.avatar.data),
    sha256: createHash('sha256').update(ctx.body.avatar.data).digest('hex')
  }))
  app.post('/images', route({ body: Type.Object({ image: fileField({ types: ['image/png', 'image/jpeg'] }) }) }), () => ({ ok: true }))
  app.post('/many', route({ body: Type.Object({ files: Type.Array(fileField()) }) }), (ctx) => ({ count: ctx.body.files.length }))
  return app
}

const postForm = (app: Kovex, path: string, body: Buffer): Promise<InjectResponse> =>
  inject(app, { method: 'POST', path, headers: multipartHeaders(), body })

test('fileField refuses a file over maxBytes and names the field, without echoing the content', async () => {
  const content = 'SECRET-CONTENT-OVER-LIMIT'
  const response = await postForm(uploadApp(), '/avatar', multipartBody([filePart('avatar', 'a.bin', content)]))
  assert.equal(response.status, HttpStatus.UnprocessableContent)
  const failures = records(record(response.json()).details)
  assert.ok(failures.some((failure) => failure.path === '/avatar/size'))
  assert.equal(response.text().includes(content), false)
})

test('fileField accepts a file of exactly maxBytes', async () => {
  const response = await postForm(uploadApp(), '/avatar', multipartBody([filePart('avatar', 'a.bin', 'x'.repeat(MAX_BYTES))]))
  assert.equal(response.status, HttpStatus.OK)
})

test('fileField refuses a content type outside types', async () => {
  const wrong = await postForm(uploadApp(), '/images', multipartBody([filePart('image', 'a.exe', 'x', 'application/x-msdownload')]))
  assert.equal(wrong.status, HttpStatus.UnprocessableContent)
  const missing = await postForm(uploadApp(), '/images', multipartBody([filePart('image', 'a.png', 'x')]))
  assert.equal(missing.status, HttpStatus.UnprocessableContent)
  const right = await postForm(uploadApp(), '/images', multipartBody([filePart('image', 'a.png', 'x', 'image/png')]))
  assert.equal(right.status, HttpStatus.OK)
})

test('a text field sent where a file is declared is refused', async () => {
  const response = await postForm(uploadApp(), '/avatar', multipartBody([textPart('avatar', 'not a file')]))
  assert.equal(response.status, HttpStatus.UnprocessableContent)
})

test('a missing file is refused', async () => {
  const response = await postForm(uploadApp(), '/avatar', multipartBody([textPart('title', 'x')]))
  assert.equal(response.status, HttpStatus.UnprocessableContent)
})

test('a field the schema does not declare is refused, not turned into a file', async () => {
  const response = await postForm(uploadApp(), '/avatar', multipartBody([filePart('avatar', 'a', 'x'), filePart('extra', 'b', 'y')]))
  assert.equal(response.status, HttpStatus.UnprocessableContent)
})

test('a repeated file field fits an array of files', async () => {
  const response = await postForm(uploadApp(), '/many', multipartBody([filePart('files', 'a', '1'), filePart('files', 'b', '2')]))
  assert.deepEqual(response.json(), { count: 2 })
})

for (const unknownKeys of Object.values(UnknownKeys)) {
  test(`a file reaches the handler with its bytes under unknownKeys ${unknownKeys}`, async () => {
    const response = await postForm(uploadApp({ unknownKeys }), '/avatar', multipartBody([filePart('avatar', 'résumé.pdf', 'ABC', 'application/pdf')]))
    assert.equal(response.status, HttpStatus.OK)
    assert.deepEqual(response.json(), { filename: 'résumé.pdf', size: 3, isBuffer: true, sha256: createHash('sha256').update('ABC').digest('hex') })
  })
}

const BIG_TEXT_LENGTH = 5000

function postJson(path: string, body: unknown): Promise<InjectResponse> {
  return inject(uploadApp(), { method: 'POST', path, headers: { [HttpHeader.ContentType]: MediaType.Json }, body: JSON.stringify(body) })
}

const jsonFile = (data: unknown, size = 1): Record<string, unknown> => ({ filename: 'x.png', contentType: 'image/png', size, data })

test('a JSON body cannot stand in for an upload: a string for data is refused', async () => {
  const response = await postJson('/avatar', { avatar: jsonFile('A'.repeat(BIG_TEXT_LENGTH)) })
  assert.equal(response.status, HttpStatus.UnprocessableContent)
})

test('a JSON body cannot stand in for an upload: an object for data is refused', async () => {
  const response = await postJson('/avatar', { avatar: jsonFile({ evil: true }) })
  assert.equal(response.status, HttpStatus.UnprocessableContent)
})

test('a JSON file whose size does not match its data is refused', async () => {
  const response = await postJson('/avatar', { avatar: jsonFile({ type: 'Buffer', data: [1] }, 1) })
  assert.equal(response.status, HttpStatus.UnprocessableContent)
})

test('a file whose size is not the length of its data is refused', () => {
  const validator = Compile(Type.Object({ avatar: fileField() }))
  assert.equal(validator.Check({ avatar: jsonFile(Buffer.from('ab'), 1) }), false)
  assert.equal(validator.Check({ avatar: jsonFile(Buffer.from('a'), 1) }), true)
})

test('validation does not walk the bytes of a large file', async () => {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(ContentNegotiation, { codecs: [multipartCodec()] })
  app.install(Validation)
  app.post('/big', route({ body: Type.Object({ file: fileField() }) }), (ctx) => ({ size: ctx.body.file.size }))
  const body = multipartBody([filePart('file', 'big.bin', Buffer.alloc(LARGE_FILE_BYTES, 1))])
  const started = performance.now()
  const response = await postForm(app, '/big', body)
  assert.deepEqual(response.json(), { size: LARGE_FILE_BYTES })
  assert.ok(performance.now() - started < VALIDATION_BOUND_MS)
})

test('the default maxConcurrent is 16 and the upload body limit is 25 MiB', () => {
  assert.equal(UploadDefaults.maxConcurrent, 16)
  assert.equal(UploadDefaults.bodyLimit, 25 * Bytes.MiB)
})

class Gate {
  readonly #opened = Promise.withResolvers<void>()
  #entered = 0
  readonly #waiters: (() => void)[] = []

  async pass(): Promise<void> {
    this.#entered += 1
    for (const waiter of this.#waiters.splice(0)) waiter()
    await this.#opened.promise
  }

  async untilEntered(count: number): Promise<void> {
    while (this.#entered < count) await new Promise<void>((resolve) => this.#waiters.push(resolve))
  }

  open(): void { this.#opened.resolve() }
}

const declaresUpload = route({ body: Type.Object({ a: Type.Optional(Type.Unknown()), file: Type.Optional(fileField()) }) })

function gatedApp(gate: Gate, uploads?: UploadsConfig): Kovex {
  const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })
  app.install(Uploads, uploads)
  app.install(ContentNegotiation, { codecs: [jsonCodec, multipartCodec()] })
  app.install(Validation)
  app.post('/held', declaresUpload, async () => { await gate.pass(); return { done: true } })
  app.post('/boom', declaresUpload, () => { throw new Error('boom') })
  app.post('/plain', () => ({ done: true }))
  app.post('/declared', route({ response: { [HttpStatus.OK]: Type.Object({ done: Type.Boolean() }) } }), () => ({ done: true }))
  return app
}

const upload = (app: Kovex, path = '/held'): Promise<InjectResponse> => postForm(app, path, multipartBody([textPart('a', '1')]))

test('Uploads answers 503 with Retry-After when maxConcurrent uploads are in progress', async () => {
  const gate = new Gate()
  const app = gatedApp(gate, { maxConcurrent: 1 })
  const first = upload(app)
  await gate.untilEntered(1)
  const refused = await upload(app)
  assert.equal(refused.status, HttpStatus.ServiceUnavailable)
  assert.equal(refused.headers[HttpHeader.RetryAfter], '1')
  assert.equal(record(refused.json()).code, ErrorCode.UploadsBusy)
  gate.open()
  assert.equal((await first).status, HttpStatus.OK)
})

test('Uploads admits the next upload once the first has been answered', async () => {
  const gate = new Gate()
  gate.open()
  const app = gatedApp(gate, { maxConcurrent: 1 })
  assert.equal((await upload(app)).status, HttpStatus.OK)
  assert.equal((await upload(app)).status, HttpStatus.OK)
})

test('Uploads frees its slot when the handler throws', async () => {
  const gate = new Gate()
  gate.open()
  const app = gatedApp(gate, { maxConcurrent: 1 })
  assert.equal((await upload(app, '/boom')).status, HttpStatus.InternalServerError)
  assert.equal((await upload(app)).status, HttpStatus.OK)
})

test('Uploads does not count a JSON request', async () => {
  const gate = new Gate()
  const app = gatedApp(gate, { maxConcurrent: 1 })
  const held = upload(app)
  await gate.untilEntered(1)
  const json = inject(app, { method: 'POST', path: '/held', body: { a: 1 } })
  await gate.untilEntered(2)
  gate.open()
  assert.equal((await json).status, HttpStatus.OK)
  assert.equal((await held).status, HttpStatus.OK)
})

test('by default 16 uploads run at once and the 17th is refused', async () => {
  const gate = new Gate()
  const app = gatedApp(gate)
  const running = Array.from({ length: UploadDefaults.maxConcurrent }, () => upload(app))
  await gate.untilEntered(UploadDefaults.maxConcurrent)
  assert.equal((await upload(app)).status, HttpStatus.ServiceUnavailable)
  gate.open()
  assert.ok((await Promise.all(running)).every((response) => response.status === HttpStatus.OK))
})

test('a maxConcurrent that is not a positive integer is refused at install', () => {
  for (const bad of [0, -1, 1.5, Number.NaN]) {
    assert.throws(() => new Kovex({ handleSignals: false }).install(Uploads, { maxConcurrent: bad }), RangeError)
  }
})

test('a multipart request to a route without uploads takes no upload slot', async () => {
  const gate = new Gate()
  const app = gatedApp(gate, { maxConcurrent: 1 })
  const held = upload(app)
  await gate.untilEntered(1)
  const plain = await upload(app, '/plain')
  gate.open()
  assert.equal(plain.status, HttpStatus.OK)
  assert.equal((await held).status, HttpStatus.OK)
})

test('a route with a declared response never gets 500 RESPONSE_CONTRACT_VIOLATED from Uploads', async () => {
  const gate = new Gate()
  const app = gatedApp(gate, { maxConcurrent: 1 })
  const held = upload(app)
  await gate.untilEntered(1)
  const declared = await upload(app, '/declared')
  gate.open()
  assert.equal(declared.status, HttpStatus.OK)
  assert.equal((await held).status, HttpStatus.OK)
})

test('Uploads declares the 503 only for routes whose body holds a file', () => {
  const appliesTo = uploadApp().errorContract().contributions.find((contribution) => contribution.status === HttpStatus.ServiceUnavailable)?.appliesTo
  const listing = (meta: Record<string, unknown>): RouteListing => ({ method: 'POST', pattern: '/x', meta })
  assert.equal(appliesTo?.(listing(declaresUpload)), true)
  assert.equal(appliesTo?.(listing(route({ body: Type.Object({ files: Type.Array(fileField()) }) }))), true)
  assert.equal(appliesTo?.(listing(route({ body: Type.Object({ title: Type.String() }) }))), false)
})

test('Uploads contributes a 503 to the error contract', () => {
  const app = uploadApp()
  const statuses = app.errorContract().contributions.map((contribution) => contribution.status)
  assert.ok(statuses.includes(HttpStatus.ServiceUnavailable))
})

async function listening(app: Kovex, run: (base: string) => Promise<void>): Promise<void> {
  const { port } = await app.listen(0, '127.0.0.1')
  try {
    await run(`http://127.0.0.1:${port}`)
  } finally {
    await app.close()
  }
}

function boundApp(bodyLimit: number | undefined, onHandler: () => void = () => undefined): Kovex {
  const app = new Kovex({ handleSignals: false, banner: false, logRequests: false })
  app.install(ContentNegotiation, { codecs: [multipartCodec()] })
  app.install(Validation)
  const spec = route({ body: Type.Object({ file: fileField() }), ...(bodyLimit === undefined ? {} : { bodyLimit }) })
  app.post('/up', spec, (ctx) => {
    onHandler()
    return { size: ctx.body.file.size, sha256: createHash('sha256').update(ctx.body.file.data).digest('hex') }
  })
  return app
}

const send = (base: string, content: Buffer): Promise<Response> =>
  fetch(`${base}/up`, { method: 'POST', headers: multipartHeaders(), body: new Uint8Array(multipartBody([filePart('file', 'f.bin', content)])) })

test('a 3 MB file posted to a route with bodyLimit UploadDefaults.bodyLimit arrives with its bytes intact', async () => {
  const content = Buffer.alloc(THREE_MB)
  for (let index = 0; index < content.length; index += 1) content[index] = index % 251
  await listening(boundApp(UploadDefaults.bodyLimit), async (base) => {
    const response = await send(base, content)
    assert.equal(response.status, HttpStatus.OK)
    assert.deepEqual(await response.json(), { size: THREE_MB, sha256: createHash('sha256').update(content).digest('hex') })
  })
})

test('a route without bodyLimit still refuses a body over the 1 MiB default', async () => {
  let reached = false
  await listening(boundApp(undefined, () => { reached = true }), async (base) => {
    const response = await send(base, Buffer.alloc(Bytes.MiB + Bytes.KiB))
    assert.equal(response.status, HttpStatus.ContentTooLarge)
  })
  assert.equal(reached, false)
})

test('a body over the route limit is refused before the handler runs', async () => {
  let reached = false
  await listening(boundApp(SMALL_ROUTE_LIMIT, () => { reached = true }), async (base) => {
    const response = await send(base, Buffer.alloc(OVER_ROUTE_LIMIT))
    assert.equal(response.status, HttpStatus.ContentTooLarge)
  })
  assert.equal(reached, false)
})

test('the multipart media type is exported with the other media types', () => {
  assert.equal(MediaType.Multipart, 'multipart/form-data')
})
