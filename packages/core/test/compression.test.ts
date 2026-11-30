import { test } from 'node:test'
import assert from 'node:assert/strict'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { Readable } from 'node:stream'
import { gunzipSync, brotliDecompressSync, brotliCompressSync, constants } from 'node:zlib'
import { Kovex } from '../src/app/app.ts'
import { HttpError } from '../src/support/errors/errors.ts'
import { Reply } from '../src/context/reply.ts'
import { createLogger, type Logger } from '../src/support/logging/logger.ts'
import { Static } from '../src/plugins/static/static-plugin.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import { Compression, CompressionConfigError, type CompressionConfig } from '../src/plugins/compression/compression.ts'

const LARGE = { items: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `item-${i}` })) }
const SMALL = { ok: true }
const VARIED = { records: Array.from({ length: 200 }, (_, i) => ({ id: i * 7919 % 100003, name: 'record-' + (i * 104729 % 99991).toString(36), score: i * 31 % 97, tags: ['alpha', 'beta', String(i % 5)] })) }
const LONG_DETAIL = 'long detail '.repeat(200)
const STREAM_CHUNK = Buffer.from('streamed-body '.repeat(200))
const PNG_TYPE = 'image/png'
const PRE_ENCODED = 'x-pre-encoded'

interface Raw {
  status: number
  headers: Record<string, string | string[] | undefined>
  body: Buffer
}

function build(config?: CompressionConfig): Kovex {
  const app = new Kovex({ logger: createLogger({ level: 'silent' }), dev: true, handleSignals: false })
  app.install(Compression, config)
  app.get('/large', () => LARGE)
  app.get('/small', () => SMALL)
  app.get('/varied', () => VARIED)
  app.get('/no-transform', () => new Reply(200, { 'content-type': 'application/json', 'cache-control': 'max-age=60, no-transform' }, JSON.stringify(LARGE)))
  app.get('/partial', () => new Reply(206, { 'content-type': 'application/json' }, JSON.stringify(LARGE)))
  app.get('/vary-hint', () => new Reply(200, { 'content-type': 'application/json', vary: 'X-Accept-Encoding-Hint' }, JSON.stringify(LARGE)))
  app.get('/boom', () => { throw new HttpError(418, LONG_DETAIL) })
  app.get('/stream', (ctx) => ctx.stream(Readable.from([STREAM_CHUNK])))
  app.get('/vary', () => new Reply(200, { 'content-type': 'application/json', vary: 'Accept-Language' }, JSON.stringify(LARGE)))
  app.get('/vary-star', () => new Reply(200, { 'content-type': 'application/json', vary: '*' }, JSON.stringify(LARGE)))
  app.get('/image', () => new Reply(200, { 'content-type': PNG_TYPE }, Buffer.alloc(4096, 1)))
  app.get('/encoded', () => new Reply(200, { 'content-type': 'application/json', 'content-encoding': PRE_ENCODED }, Buffer.alloc(4096, 1)))
  return app
}

function fetchRaw(port: number, path: string, acceptEncoding?: string, method = 'GET'): Promise<Raw> {
  const headers = acceptEncoding === undefined ? {} : { 'accept-encoding': acceptEncoding }
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, headers, method }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }))
    }).on('error', reject).end()
  })
}

async function withServer(config: CompressionConfig | undefined, run: (get: (p: string, ae?: string, method?: string) => Promise<Raw>) => Promise<void>): Promise<void> {
  const app = build(config)
  const { port } = await app.listen(0)
  try {
    await run((p, ae, m) => fetchRaw(port, p, ae, m))
  } finally {
    await app.close()
  }
}

test('large JSON is gzipped when accepted and decompresses to the original', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/large', 'gzip')
    assert.equal(r.headers['content-encoding'], 'gzip')
    assert.equal(r.headers['vary'], 'Accept-Encoding')
    assert.equal(Number(r.headers['content-length']), r.body.length)
    assert.deepEqual(JSON.parse(gunzipSync(r.body).toString()), LARGE)
  })
})

test('brotli wins when the client ranks it higher', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/large', 'gzip;q=0.5, br')
    assert.equal(r.headers['content-encoding'], 'br')
    assert.deepEqual(JSON.parse(brotliDecompressSync(r.body).toString()), LARGE)
  })
})

test('q=0 excludes an encoding', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/large', 'br;q=0, gzip')
    assert.equal(r.headers['content-encoding'], 'gzip')
    const none = await get('/large', 'br;q=0, gzip;q=0')
    assert.equal(none.headers['content-encoding'], undefined)
  })
})

test('a small body is untouched', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/small', 'gzip')
    assert.equal(r.headers['content-encoding'], undefined)
    assert.deepEqual(JSON.parse(r.body.toString()), SMALL)
  })
})

test('an image content type is untouched', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/image', 'gzip')
    assert.equal(r.headers['content-encoding'], undefined)
    assert.equal(r.body.length, 4096)
  })
})

test('an already-encoded reply is untouched', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/encoded', 'gzip')
    assert.equal(r.headers['content-encoding'], PRE_ENCODED)
    assert.equal(r.body.length, 4096)
  })
})

test('no Accept-Encoding leaves the body alone but still sets Vary', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/large')
    assert.equal(r.headers['content-encoding'], undefined)
    assert.equal(r.headers['vary'], 'Accept-Encoding')
  })
})

test('threshold and encodings are configurable', async () => {
  await withServer({ thresholdBytes: 1, encodings: ['deflate'] }, async (get) => {
    const r = await get('/small', 'gzip, deflate')
    assert.equal(r.headers['content-encoding'], 'deflate')
  })
})

test('a wildcard accepts the first configured encoding', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/large', '*')
    assert.equal(r.headers['content-encoding'], 'br')
  })
})

test('a thrown HttpError over the threshold is compressed, keeping its status', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/boom', 'gzip')
    assert.equal(r.status, 418)
    assert.equal(r.headers['content-encoding'], 'gzip')
    assert.equal(r.headers['vary'], 'accept, Accept-Encoding')
    assert.match(gunzipSync(r.body).toString(), new RegExp(LONG_DETAIL.trim()))
  })
})

test('an unmatched route 404 is compressed when over the threshold', async () => {
  await withServer({ thresholdBytes: 10 }, async (get) => {
    const r = await get('/nope', 'gzip')
    assert.equal(r.status, 404)
    assert.equal(r.headers['content-encoding'], 'gzip')
    assert.match(String(r.headers['vary']), /Accept-Encoding/)
    assert.equal(JSON.parse(gunzipSync(r.body).toString()).status, 404)
  })
})

test('HEAD states the length its GET would have had and sends no body', async () => {
  await withServer(undefined, async (get) => {
    const full = await get('/large', 'gzip')
    const head = await get('/large', 'gzip', 'HEAD')
    assert.equal(head.body.length, 0)
    assert.equal(head.headers['content-length'], String(full.body.length))
  })
})

test('a streamed body passes through unchanged', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/stream', 'gzip')
    assert.equal(r.headers['content-encoding'], undefined)
    assert.deepEqual(r.body, STREAM_CHUNK)
  })
})

test('equal quality is broken by the configured order', async () => {
  await withServer({ encodings: ['deflate', 'gzip'] }, async (get) => {
    assert.equal((await get('/large', 'gzip, deflate')).headers['content-encoding'], 'deflate')
    assert.equal((await get('/large', 'deflate;q=0.4, gzip;q=0.4')).headers['content-encoding'], 'deflate')
  })
})

test('*;q=0 excludes every encoding not named explicitly', async () => {
  await withServer({ encodings: ['br', 'gzip', 'deflate'] }, async (get) => {
    assert.equal((await get('/large', 'gzip, *;q=0')).headers['content-encoding'], 'gzip')
    assert.equal((await get('/large', '*;q=0')).headers['content-encoding'], undefined)
  })
})

test('an existing Vary is extended without duplicates', async () => {
  await withServer(undefined, async (get) => {
    assert.equal((await get('/vary', 'gzip')).headers['vary'], 'Accept-Language, Accept-Encoding')
  })
})

test('Vary: * stays *', async () => {
  await withServer(undefined, async (get) => {
    assert.equal((await get('/vary-star', 'gzip')).headers['vary'], '*')
  })
})

const BROTLI_FAST_QUALITY = 4
const BROTLI_ZLIB_DEFAULT_QUALITY = 11

test('brotli uses quality 4, not the zlib default of 11', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/varied', 'br')
    assert.equal(r.headers['content-encoding'], 'br')
    const original = Buffer.from(JSON.stringify(VARIED))
    const atFast = brotliCompressSync(original, { params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_FAST_QUALITY } })
    const atDefault = brotliCompressSync(original, { params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_ZLIB_DEFAULT_QUALITY } })
    assert.notEqual(atFast.length, atDefault.length)
    assert.deepEqual(r.body, atFast)
  })
})

test('a negative, fractional or NaN threshold is rejected at install', () => {
  for (const thresholdBytes of [-1, 1.5, Number.NaN]) {
    assert.throws(() => build({ thresholdBytes }), CompressionConfigError)
  }
})

test('an unknown encoding is rejected at install, and the message names it', () => {
  // The type forbids 'zstd'; a JavaScript or JSON caller can still pass it, so the plugin must refuse it at install.
  // @ts-expect-error proves the compile-time rule; the runtime check is what this test pins
  const install = () => build({ encodings: ['zstd'] })
  assert.throws(install, (error: unknown) => error instanceof CompressionConfigError && error.message.includes('zstd'))
})

test('Cache-Control no-transform leaves the body alone', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/no-transform', 'gzip')
    assert.equal(r.headers['content-encoding'], undefined)
    assert.deepEqual(JSON.parse(r.body.toString()), LARGE)
  })
})

test('a 206 partial reply is not compressed', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/partial', 'gzip')
    assert.equal(r.status, 206)
    assert.equal(r.headers['content-encoding'], undefined)
  })
})

test('a Vary token that only contains the name does not count as present', async () => {
  await withServer(undefined, async (get) => {
    assert.equal((await get('/vary-hint', 'gzip')).headers['vary'], 'X-Accept-Encoding-Hint, Accept-Encoding')
  })
})

test('a browser header with equal qualities picks brotli, and the reply decompresses', async () => {
  await withServer(undefined, async (get) => {
    const r = await get('/varied', 'gzip, deflate, br')
    assert.equal(r.headers['content-encoding'], 'br')
    assert.deepEqual(JSON.parse(brotliDecompressSync(r.body).toString()), VARIED)
  })
})

function orderWarnings(install: (app: Kovex) => void): string[] {
  const warnings: string[] = []
  const logger: Logger = {
    debug: () => {}, info: () => {}, error: () => {},
    warn: (message) => { warnings.push(message) },
    child: () => logger
  }
  install(new Kovex({ logger, handleSignals: false }))
  return warnings.filter((message) => message === LogEvent.CompressionAfterStatic)
}

test('installing Compression after Static logs the order warning once', () => {
  const warnings = orderWarnings((app) => app.install(Static, { root: tmpdir() }).install(Compression))
  assert.equal(warnings.length, 1)
})

test('installing Compression before Static logs no order warning', () => {
  const warnings = orderWarnings((app) => app.install(Compression).install(Static, { root: tmpdir() }))
  assert.equal(warnings.length, 0)
})
