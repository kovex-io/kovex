import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { REPOSITORY_CONDITION } from '../../../scripts/release/pack-contents.ts'
import { record, text } from '../../../test-support/values.ts'

const PACKAGE_DIRECTORY = path.resolve(import.meta.dirname, '..')

// The public runtime API of each entry point, exactly. Adding or removing an export must be a deliberate edit here.
const EXPECTED: Readonly<Record<string, readonly string[]>> = {
  '.': [
    'Bytes',
    'Capability',
    'ConfigError',
    'ContentType',
    'Controller',
    'Ctx',
    'Delete',
    'Empty',
    'ErrorCode',
    'Get',
    'HeaderValue',
    'HttpError',
    'HttpHeader',
    'HttpMethod',
    'HttpStatus',
    'KOVEX_VERSION',
    'Kovex',
    'MediaType',
    'NodeHttpTransport',
    'Patch',
    'Post',
    'ProblemSchema',
    'Put',
    'Reply',
    'ResponseMode',
    'appendHeader',
    'buildOpenApiDocument',
    'codeForStatus',
    'createLogger',
    'defineConfig',
    'route',
    't',
    'toReply'
  ],
  './internal': [
    'ArtifactStore',
    'BannerMode',
    'RouteTable',
    'Router',
    'artifactKey',
    'colorEnabled',
    'formatClock',
    'formatTag',
    'renderBanner',
    'routeKey',
    'schemaFingerprint'
  ],
  './server': ['BodyFramingKind', 'HttpParseError', 'HttpParser', 'KovexHttpServer', 'StreamingNotSupportedError'],
  './testing': ['inject'],
  './content-negotiation': ['AcceptMode', 'ContentNegotiation', 'acceptsMediaType', 'jsonCodec'],
  './validation': ['RequestPart', 'UnknownKeys', 'Validation', 'ValidationError', 'ValidatorCache'],
  './docs': ['Docs'],
  './cors': ['Cors', 'CorsConfigError'],
  './security-headers': ['SecurityHeaders'],
  './rate-limit': ['MemoryRateLimitStore', 'RateLimit'],
  './auth': ['Auth', 'JwtConfigError', 'createApiKeyStrategy', 'createJwtStrategy'],
  './health': ['Health'],
  './metrics': ['Metrics'],
  './compression': ['Compression', 'CompressionConfigError'],
  './cookies': ['CookieDefaults', 'CookieError', 'CookieJar', 'CookieSigner', 'Cookies', 'SameSite', 'cookiesOf'],
  './forms': ['FORM_CSRF_FIELD', 'FormDefaults', 'MultipartDefaults', 'UploadDefaults', 'Uploads', 'fileField', 'formCodec', 'multipartCodec'],
  './session': ['MemorySessionStore', 'Session', 'SessionError', 'createSessionStrategy', 'csrfTokenOf', 'logIn', 'logOut', 'sessionOf'],
  './static': ['Static', 'StaticConfigError', 'isFingerprintedAsset']
}

const manifestExports = record(record(JSON.parse(readFileSync(path.join(PACKAGE_DIRECTORY, 'package.json'), 'utf8'))).exports)

for (const [entry, names] of Object.entries(EXPECTED)) {
  test(`${entry} exports exactly its public names`, async () => {
    const source = text(record(manifestExports[entry])[REPOSITORY_CONDITION])
    const mod: Record<string, unknown> = await import(path.join(PACKAGE_DIRECTORY, source))
    assert.deepEqual(Object.keys(mod).sort(), names)
  })
}

test('every entry in package.json exports has its public names listed here', () => {
  assert.deepEqual(Object.keys(manifestExports).sort(), Object.keys(EXPECTED).sort())
})
