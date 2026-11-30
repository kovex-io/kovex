import { brotliCompress, constants as zlibConstants, deflate, gzip } from 'node:zlib'
import { promisify } from 'node:util'
import type { Plugin } from '../../app/plugin.ts'
import type { Reply } from '../../context/reply.ts'
import { HttpHeader, type ResponseHeaderValue } from '../../support/http/http-header.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { appendVaryToken, hasListToken, varyValueOf } from '../../support/http/header-list.ts'
import { MediaType } from '../../support/http/media-type.ts'
import { MediaRangeSyntax, mediaTypeOf, qualityFromParameters } from '../../support/http/media-range.ts'
import { Phase } from '../../app/request/pipeline.ts'
import { PluginName } from '../../app/plugin-order.ts'
import { Encoding } from '../../support/text/encoding.ts'

export type CompressionEncoding = 'br' | 'gzip' | 'deflate'

export interface CompressionConfig {
  /** The smallest body, in bytes, that is compressed. Default 1024. */
  thresholdBytes?: number
  /** The encodings offered, in the server's order of preference. Default `['br', 'gzip']`. */
  encodings?: readonly CompressionEncoding[]
}

const PLUGIN_NAME = PluginName.Compression
const DEFAULT_THRESHOLD_BYTES = 1024
const DEFAULT_ENCODINGS: readonly CompressionEncoding[] = ['br', 'gzip']
const VARY_VALUE = 'Accept-Encoding'
const ENCODING_WILDCARD = '*'
const NO_TRANSFORM = 'no-transform'

/** Thrown by `install` when the threshold or an encoding is not one the plugin can use. */
export class CompressionConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CompressionConfigError'
  }
}

const CompressionMessage = {
  invalidThreshold: (value: number): string => `thresholdBytes must be a non-negative integer, got ${value}`,
  unknownEncoding: (name: string): string => `unknown encoding ${name}; use one of ${Object.keys(compressors).join(', ')}`
} as const

// Quality 4 measured the same as gzip (docs/benchmarks.md, Compression table).
const BROTLI_QUALITY = 4
const BROTLI_OPTIONS = { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY } }

function brotli(body: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    brotliCompress(body, BROTLI_OPTIONS, (error, result) => (error ? reject(error) : resolve(result)))
  })
}

const compressors: Record<CompressionEncoding, (body: Buffer) => Promise<Buffer>> = {
  br: brotli,
  gzip: promisify(gzip),
  deflate: promisify(deflate)
}

// Media types whose payload is already compressed (or gains nothing from it).
const INCOMPRESSIBLE_PREFIXES = ['image/', 'audio/', 'video/', 'font/'] as const
const INCOMPRESSIBLE_TYPES: ReadonlySet<string> = new Set([
  'application/zip', 'application/gzip', 'application/x-gzip', 'application/zstd',
  'application/x-bzip2', 'application/x-7z-compressed', 'application/x-rar-compressed', 'application/pdf',
  'application/wasm', MediaType.OctetStream
])
const COMPRESSIBLE_IMAGES: ReadonlySet<string> = new Set(['image/svg+xml', 'image/bmp', 'image/x-icon'])

function isCompressible(contentType: ResponseHeaderValue | undefined): boolean {
  if (typeof contentType !== 'string') return false
  const mediaType = mediaTypeOf(contentType)
  if (COMPRESSIBLE_IMAGES.has(mediaType)) return true
  if (INCOMPRESSIBLE_TYPES.has(mediaType)) return false
  return !INCOMPRESSIBLE_PREFIXES.some((prefix) => mediaType.startsWith(prefix))
}

function parseEncodingQualities(header: string): Map<string, number> {
  const qualities = new Map<string, number>()
  for (const item of header.split(MediaRangeSyntax.RangeSeparator)) {
    const [name = '', ...parameters] = item.split(MediaRangeSyntax.ParameterSeparator)
    const key = name.trim().toLowerCase()
    if (key !== '') qualities.set(key, qualityFromParameters(parameters))
  }
  return qualities
}

// The configured encoding the client ranks highest; the server's order breaks ties. Undefined when none is acceptable.
function chooseEncoding(header: string | undefined, offered: readonly CompressionEncoding[]): CompressionEncoding | undefined {
  if (header === undefined) return undefined
  const qualities = parseEncodingQualities(header)
  const wildcard = qualities.get(ENCODING_WILDCARD) ?? 0
  let best: CompressionEncoding | undefined
  let bestQuality = 0
  for (const encoding of offered) {
    const quality = qualities.get(encoding) ?? wildcard
    if (quality > bestQuality) { best = encoding; bestQuality = quality }
  }
  return best
}

function addVary(reply: Reply): void {
  reply.headers[HttpHeader.Vary] = appendVaryToken(varyValueOf(reply.headers), VARY_VALUE)
}

// A partial body is a slice of a representation, and `no-transform` forbids changing its encoding.
function isTransformable(reply: Reply): boolean {
  if (reply.status === HttpStatus.PartialContent) return false
  return !hasListToken(String(reply.headers[HttpHeader.CacheControl] ?? ''), NO_TRANSFORM)
}

// Only a fully buffered body can be measured and compressed; streams, empty replies and encoded replies pass through.
function bufferedBody(reply: Reply): Buffer | undefined {
  if (HttpHeader.ContentEncoding in reply.headers || !isCompressible(reply.headers[HttpHeader.ContentType])) return undefined
  if (!isTransformable(reply)) return undefined
  if (typeof reply.body === 'string') return Buffer.from(reply.body, Encoding.Utf8)
  return Buffer.isBuffer(reply.body) ? reply.body : undefined
}

async function compress(reply: Reply, body: Buffer, encoding: CompressionEncoding): Promise<void> {
  const compressed = await compressors[encoding](body)
  reply.body = compressed
  reply.headers[HttpHeader.ContentEncoding] = encoding
}

function isEncoding(name: string): name is CompressionEncoding {
  return Object.hasOwn(compressors, name)
}

function assertValidConfig(threshold: number, offered: readonly string[]): void {
  if (!Number.isInteger(threshold) || threshold < 0) throw new CompressionConfigError(CompressionMessage.invalidThreshold(threshold))
  for (const name of offered) {
    if (!isEncoding(name)) throw new CompressionConfigError(CompressionMessage.unknownEncoding(name))
  }
}

/**
 * Compresses buffered replies with brotli, gzip or deflate, as the client's `Accept-Encoding` allows. Opt-in: every reply
 * is compressed on the libuv thread pool, which roughly halves GET throughput on a 1.6 KB JSON reply (docs/benchmarks.md).
 * Install it when bandwidth matters more than requests per second, or let a reverse proxy compress instead.
 */
export const Compression: Plugin<CompressionConfig | void> = {
  name: PLUGIN_NAME,
  install(app, config) {
    const threshold = config?.thresholdBytes ?? DEFAULT_THRESHOLD_BYTES
    const offered = config?.encodings ?? DEFAULT_ENCODINGS
    assertValidConfig(threshold, offered)
    app.intercept(Phase.Fallback, async (ctx, next) => {
      const reply = await next()
      const body = bufferedBody(reply)
      if (body === undefined || body.length < threshold) return reply
      addVary(reply)
      const encoding = chooseEncoding(ctx.headers[HttpHeader.AcceptEncoding], offered)
      if (encoding !== undefined) await compress(reply, body, encoding)
      return reply
    })
  }
}
