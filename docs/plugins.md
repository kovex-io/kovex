# Plugins

A plugin is installed with `app.install(Plugin, config)`. Each one registers routes, interceptors, or both. Interceptors run in a fixed phase order:

`setup`, `monitoring`, `security`, `negotiation`, `validation`, `call`, `fallback`

Every plugin is imported from its own entry point, `@kovex/core/<name>`, so an app carries only the plugins it imports. Every example below is type-checked against the source. Defaults come from each plugin's code.

**Cost.** `docs/benchmarks.md` records measurements for Compression, Session, Static and the response modes. The other plugins have not been benchmarked individually, so no cost is claimed for them. Each adds one interceptor to the request path.

**Time.** `RateLimit`, `Health` and `Metrics` read the clock and the file system through `app.runtime`, not from the system, and measure durations on its monotonic clock. A test passes `new Kovex({ runtime })` to control them. The JWT strategy is built before any app exists, so it follows the app runtime only when given it: `createJwtStrategy(options, app.runtime)`.

| Plugin | Phase | Measured cost |
|---|---|---|
| [`Health`](#health) | `setup` | not measured |
| [`SecurityHeaders`](#securityheaders) | `security` | not measured |
| [`Cors`](#cors) | `setup` | not measured |
| [`RateLimit`](#ratelimit) | `security` | not measured |
| [`Metrics`](#metrics) | `setup`, `monitoring` | not measured |
| [`Auth`](#auth) | `security` | not measured |
| [`ContentNegotiation`](#contentnegotiation) | `negotiation` | not measured |
| [`Validation`](#validation) | `validation` | not measured |
| [`Compression`](#compression) | `fallback` | -53 percent GET on a 1.6 KB reply (opt-in only) |
| [`Docs`](#docs) | none (routes only) | not measured |
| [`Cookies`](#cookies) | `setup` | not measured |
| [`Forms`](#forms) (`Uploads`) | `setup` | not measured |
| [`Session`](#session) | `setup`, `security` (CSRF) | -21.3 percent GET with a valid session cookie (indicative, spread 9.2 percent) |
| [`Static`](#static) | `fallback` | 12,819 req/s for a 931-byte file; not comparable with a JSON route |

## Health

Liveness and readiness endpoints for orchestrators.

```ts
import { Kovex } from '@kovex/core'
import { Health, type ReadinessCheck } from '@kovex/core/health'

const database: ReadinessCheck = { name: 'database', check: async () => true }

const app = new Kovex()
app.install(Health, { checks: [database], maxEventLoopDelayMs: 200 })
```

| Key | Default | Meaning |
|---|---|---|
| `liveness` | `/health` | Path that answers 200 `{"status":"ok"}` while the process runs |
| `readiness` | `/ready` | Path that answers 200 only when ready, else 503 with `Retry-After: 1` |
| `maxEventLoopDelayMs` | `200` | p99 event loop delay above which the app is overloaded |
| `checks` | none | `ReadinessCheck` entries; all must return true, and a throw counts as false |
| `sensor` | Node event loop histogram | A `LoadSensor` with `p99DelayMs()`, for tests or another source |

Readiness turns 503 as soon as shutdown begins or the app is overloaded. While overloaded, every other path is shed with a 503 (code `OVERLOADED`) and `Retry-After: 1`. The two health paths are never shed. Phase: `setup`. The routes are hidden from the OpenAPI document. Call `app.install(Health)` with no config to take every default.

## SecurityHeaders

Adds response headers that harden browsers' handling of replies.

```ts
import { Kovex } from '@kovex/core'
import { SecurityHeaders } from '@kovex/core/security-headers'

const app = new Kovex()
app.install(SecurityHeaders, {
  strictTransportSecurity: 'max-age=31536000; includeSubDomains',
  frameOptions: 'SAMEORIGIN'
})
```

| Key | Default | Meaning |
|---|---|---|
| `frameOptions` | `DENY` | `X-Frame-Options`; `DENY` or `SAMEORIGIN` |
| `referrerPolicy` | `no-referrer` | `Referrer-Policy` |
| `strictTransportSecurity` | not sent | `Strict-Transport-Security` |
| `contentSecurityPolicy` | not sent | `Content-Security-Policy`; applies to every reply |

`X-Content-Type-Options: nosniff` and `Cross-Origin-Opener-Policy: same-origin` are always sent. A header a handler already set is kept. If you install `Docs`, the CSP must allow the Swagger UI CDN and its inline script and style, or `/docs` will not render. Phase: `security`.

## Cors

Cross-origin resource sharing, including preflight.

```ts
import { Kovex } from '@kovex/core'
import { Cors } from '@kovex/core/cors'

const app = new Kovex()
app.install(Cors, {
  origin: ['https://app.example.com'],
  credentials: true,
  maxAgeSeconds: 600
})
```

| Key | Default | Meaning |
|---|---|---|
| `origin` | required | `'*'`, one origin, a list of exact origins, or a function `(origin) => boolean` |
| `methods` | `GET, HEAD, POST, PUT, PATCH, DELETE` | `Access-Control-Allow-Methods` on a preflight |
| `allowedHeaders` | the preflight's requested headers | `Access-Control-Allow-Headers` |
| `exposedHeaders` | none | `Access-Control-Expose-Headers` |
| `credentials` | `false` | Sends `Access-Control-Allow-Credentials: true` |
| `maxAgeSeconds` | not sent | `Access-Control-Max-Age` |

`credentials: true` together with `origin: '*'` throws `CorsConfigError` at install, because browsers reject it. A preflight from an allowed origin is answered 204 without reaching the route. `Vary: Origin` is added unless the origin is `'*'`. Phase: `setup`.

## RateLimit

Fixed-window request limiting per key.

```ts
import { Kovex } from '@kovex/core'
import { RateLimit, MemoryRateLimitStore } from '@kovex/core/rate-limit'

const app = new Kovex()
app.install(RateLimit, {
  max: 100,
  windowMs: 60_000,
  store: new MemoryRateLimitStore(10_000),
  trustProxy: false
})
```

| Key | Default | Meaning |
|---|---|---|
| `max` | required | Requests allowed per key in one window |
| `windowMs` | required | Window length in milliseconds |
| `key` | the socket address | `(ctx) => string`; keep keys short, they are not length-bounded |
| `store` | `new MemoryRateLimitStore()` | A `RateLimitStore`; implement `hit(key, windowMs, nowMs)` for a shared store |
| `trustProxy` | `false` | The number of proxies in front of the application (`1` behind one load balancer). The key is the `x-forwarded-for` entry that many places from the right |
| `ipv6Prefix` | `56` | How many leading bits of an IPv6 address make the default key, an integer from 1 to 128. A client usually owns a whole prefix, so whole addresses would let it mint keys at will. IPv4 addresses are keyed whole, and an IPv4-mapped IPv6 address (`::ffff:a.b.c.d`, as a dual-stack listener reports it) is keyed as that IPv4 address. Not applied to a custom `key` |
| `methods` | every request | The `HttpMethod` values that are limited, for example `[HttpMethod.POST, HttpMethod.PATCH, HttpMethod.DELETE]` to limit writes only. Other requests are not counted and carry no `RateLimit-*` header, and the API document lists 429 only on the routes of the listed methods. Listing `GET` also limits `HEAD`, which the GET handler answers. The listed methods share one budget per key, and the key, `ipv6Prefix` and store apply to them as without the option |
| `clock` | `app.runtime.now` | Milliseconds since the epoch; the app's runtime clock unless given, so `new Kovex({ runtime })` controls it in tests |

`MemoryRateLimitStore(maxKeys = 10_000)` evicts the least recently used key when it is full, so a new client is always counted; a key is dropped only after `maxKeys` other keys arrived since its last hit, so a flood of distinct keys (a /56 botnet, say) can push out a quiet client's counter. It throws `RangeError` for a non-positive-integer `maxKeys`. `RateLimit` throws `RangeError` at install unless `max` is a positive integer, `windowMs` a positive finite number, `ipv6Prefix` an integer from 1 to 128 and `methods` a non-empty list of `HttpMethod` values (an empty list would limit nothing). `trustProxy` is a count because each proxy appends the address it received from: with one load balancer the last entry is the client, and everything to its left was sent by the client and is ignored. A count that is too high trusts an entry the client wrote, so clients can pick their own key; a count that is too low keys every client on a proxy address, so they share one budget. When the list is shorter than the count, or the entry is not an IP address, the key is the socket address. `true`, `0`, negative and non-integer values throw `RangeError` at install. Every reply to a limited method carries `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`. Over the limit the answer is 429 (code `RATE_LIMITED`) with `Retry-After`. Phase: `security`. The in-memory store is per process; behind several instances use a shared store.

## Metrics

Prometheus metrics, plus `traceparent` reading.

```ts
import { Kovex } from '@kovex/core'
import { Metrics } from '@kovex/core/metrics'

const app = new Kovex()
app.install(Metrics, { path: '/metrics', includeProcess: true })
```

| Key | Default | Meaning |
|---|---|---|
| `path` | `/metrics` | Scrape path (GET) |
| `buckets` | `0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10` seconds | Request duration histogram buckets |
| `includeProcess` | `false` | Adds `process_resident_memory_bytes` and `nodejs_eventloop_lag_seconds` |
| `auth` | `false` | Require a credential for the scrape, checked by the installed `Auth` strategies |

Series: `http_requests_total`, `http_request_duration_seconds`, `http_requests_in_flight`, labelled by method, route pattern and status. A request that matches no route is labelled `unmatched`, and an unknown method `other`, so a scanner cannot grow the label set. `includeProcess` keeps an event loop histogram enabled for the life of the process. Phases: `setup` (reads `traceparent`) and `monitoring` (measures).

The scrape is a hidden route (GET on `path`), so it is absent from the OpenAPI document, a route of your own on the same method and path fails at registration as a duplicate, and the security phase runs before it: `RateLimit` counts scrapes. Route patterns, the status mix and memory figures are readable by anyone who reaches the listener unless you close it one of two ways: `auth: true` with `Auth` installed, or a network rule on the path. `auth: true` without `Auth` fails at start-up. Scrapes are not counted in the request series.

## Auth

Route-level authentication through strategies. A route opts in with `route({ auth: true })`; routes without it are untouched.

```ts
import { Kovex, route } from '@kovex/core'
import { Auth, createApiKeyStrategy, createJwtStrategy, type Principal } from '@kovex/core/auth'

const apiKeys = new Map<string, Principal>([['k-123', { subject: 'service-a', claims: {} }]])

const app = new Kovex()
app.install(Auth, {
  strategies: [
    createJwtStrategy({
      algorithms: ['HS256'],
      key: process.env.JWT_SECRET ?? 'a-development-secret-of-at-least-32-bytes',
      issuer: 'https://id.example.com',
      audience: 'my-api'
    }),
    createApiKeyStrategy(apiKeys)
  ]
})

app.get('/me', route({ auth: true }), (ctx) => ({ me: ctx.state.principal }))
```

`Auth` takes `strategies`, tried in order; the first to return a `Principal` wins and is stored at `ctx.state.principal`. With none, the answer is 401 (code `UNAUTHORIZED`) with `WWW-Authenticate: Bearer`. A strategy that throws is treated as no credential, and only its name and error class are logged, never the message. Phase: `security`.

With `Docs` installed, each `auth: true` route in the OpenAPI document lists the security schemes of the installed strategies (any one of them admits the caller) and the `401` response `Auth` declares. The built-in strategies describe themselves; a custom strategy sets `scheme` (an `OpenApiSecurityScheme`, or a function of the app that returns one and may throw to refuse the install) to be included. The scheme travels with the strategy, so spreading or wrapping a built-in strategy keeps it.

`createApiKeyStrategy(keys)` matches the `x-api-key` header against a `Map<string, Principal>`, comparing SHA-256 digests in constant time.

`createJwtStrategy(options)` verifies a bearer token:

| Key | Default | Meaning |
|---|---|---|
| `algorithms` | required | Allow-list from `HS256`, `RS256`, `ES256` (P-256); the token's own `alg` is never trusted alone |
| `key` | required | A `KeyObject`, or a string used as the HS256 secret |
| `issuer` | not checked | Required `iss` |
| `audience` | not checked | Required `aud` (string or array containing it) |
| `clock` | the system clock, or the runtime's `now` when `createJwtStrategy(options, app.runtime)` is given it | Milliseconds since the epoch; pass `app.runtime` as the second argument so `new Kovex({ runtime })` controls expiry in tests |

A string secret must be at least 32 bytes, and the key must suit every listed algorithm, otherwise `JwtConfigError` is thrown at setup. A token needs a numeric `exp` in the future, an `nbf` not in the future if present, and a non-empty `sub`.

## ContentNegotiation

Parses request bodies by `Content-Type` into `ctx.body` and answers 406 where a route's response schema cannot be sent as the client's `Accept` asks. It provides `Capability.BodyParsing`, which a route with a `body` schema needs.

```ts
import { Kovex, route, t } from '@kovex/core'
import { AcceptMode, ContentNegotiation, jsonCodec } from '@kovex/core/content-negotiation'
import { Validation } from '@kovex/core/validation'

const app = new Kovex()
app.install(ContentNegotiation, { codecs: [jsonCodec], accept: AcceptMode.Enforce })
app.install(Validation)

const createUser = route({ body: t.Object({ name: t.String() }), response: { 201: t.Object({ name: t.String() }) } })
app.post('/users', createUser, (ctx) => ({ name: ctx.body.name }))
```

| Key | Default | Meaning |
|---|---|---|
| `codecs` | `[jsonCodec]` | The body parsers, matched on the media type of `Content-Type` without parameters. A `BodyCodec` has `contentType`, `parse(body, contentType)` and an optional `textValues` flag that tells `Validation` every leaf is text. `formCodec` and `multipartCodec` are in [Forms](#forms) |
| `accept` | `'enforce'` | `AcceptMode.Enforce` answers 406 on a route with a `response` schema when `Accept` excludes JSON and problem+json; `AcceptMode.Ignore` skips the check. A missing or blank `Accept` admits everything |

`jsonCodec` refuses prototype-polluting keys and excessive nesting. A body that a codec cannot parse is answered 400 (`MALFORMED_BODY`); the parser's reason goes to the logs, not to the client. A request with a body whose `Content-Type` is missing or has no codec is answered 415 on a route that declares a `body` schema, with the supported media types in `detail`, and is passed on unparsed on other routes. An empty body is never parsed. `acceptsMediaType(acceptHeader, mediaType)` is exported for code that needs the same check. Phase: `negotiation`.

## Validation

Checks a route's declared `params`, `query` and `body` against their schemas, converts text values, and gives the handler the checked values. It provides `Capability.Validation`. With `@kovex/build`, `kovex build` generates the validators ahead of time and the plugin uses them; without them it compiles each schema once on first use, with the same answers.

```ts
import { Kovex, route, t } from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'
import { UnknownKeys, Validation } from '@kovex/core/validation'

const app = new Kovex()
app.install(ContentNegotiation)
app.install(Validation, { unknownKeys: UnknownKeys.Strip, coerce: true, status: 422, maxErrors: 20 })

const listUsers = route({ query: t.Object({ page: t.Integer({ minimum: 1 }) }) })
app.get('/users', listUsers, (ctx) => ({ page: ctx.query.page }))
```

| Key | Default | Meaning |
|---|---|---|
| `unknownKeys` | `'reject'` | A property the schema does not declare: `UnknownKeys.Reject` refuses the request, `Strip` removes it, `Keep` leaves it |
| `coerce` | `true` | Converts text values (path parameters, query, and form fields from a codec with `textValues`) to the schema's types. A number or boolean must be written in canonical form: no padding, sign, exponent or leading zeros |
| `status` | `422` | The status of a refusal |
| `maxErrors` | `20` | Most reasons listed in a refusal; a non-negative safe integer, anything else throws `RangeError` at install |
| `onInvalid` | none | `(error, ctx) => Reply \| undefined`: answers a refused request itself; return `undefined` to keep the default reply |

A refused request is answered with a `ValidationError` (`code` `VALIDATION_FAILED`). Its `errors`, also sent as the body's `details`, list each reason as `{ in, path, message }`: the part (`params`, `query` or `body`), the JSON Pointer to the value, and the message. A required part that is missing is refused the same way. Phase: `validation`.

## Compression

Response compression with `br`, `gzip` or `deflate`. **Opt-in only: it is not installed by default and it is expensive.**

```ts
import { Kovex } from '@kovex/core'
import { Compression } from '@kovex/core/compression'

const app = new Kovex()
app.install(Compression, { thresholdBytes: 1024, encodings: ['br', 'gzip'] })
```

| Key | Default | Meaning |
|---|---|---|
| `thresholdBytes` | `1024` | Smaller bodies are sent as they are |
| `encodings` | `['br', 'gzip']` | Offered encodings; the client's quality values rank them and this order breaks ties |

Measured on 2026-11-16: a GET of a 1,581-byte JSON reply dropped from a median of 47,211 to 22,072 requests per second with gzip (-53.2 percent), and to 21,835 with brotli at quality 4 (-53.8 percent). See `docs/benchmarks.md`. Install it when bandwidth matters more than requests per second, or compress at a reverse proxy. Streams, already encoded replies, `206` partial replies, replies with `Cache-Control: no-transform` and incompressible media types (images other than SVG, audio, video, fonts, archives, PDF) pass through. Brotli runs at quality 4, which measured the same as gzip in the benchmarks. `thresholdBytes` must be a non-negative integer and each encoding one of `br`, `gzip`, `deflate`; anything else throws `CompressionConfigError` at install. `Vary: Accept-Encoding` is added. Phase: `fallback`.

## Docs

Serves the OpenAPI document and Swagger UI.

```ts
import { Kovex } from '@kovex/core'
import { Docs } from '@kovex/core/docs'

const app = new Kovex()
app.install(Docs, { info: { title: 'Orders API', version: '1.0.0' } })
```

| Key | Default | Meaning |
|---|---|---|
| `info` | required | OpenAPI `info` (title, version) |
| `enabled` | on in development, off in production | Overridden by the `KOVEX_DOCS` environment variable |
| `path` | `/docs` | Swagger UI page |
| `specPath` | `/openapi.json` | OpenAPI document |

The routes are hidden from the document itself. The page loads Swagger UI from a CDN, so a strict `contentSecurityPolicy` must allow it.

## Cookies

Reading and setting cookies, several per reply, signed with HMAC-SHA256 over the cookie's name and value, so a signed value does not verify under another cookie name.

```ts
import { Kovex } from '@kovex/core'
import { Cookies, cookiesOf } from '@kovex/core/cookies'

const app = new Kovex()
const DEVELOPMENT_SECRET = 'a-development-secret-of-at-least-32-bytes' // published here: never used outside development
const cookieSecret = process.env.COOKIE_SECRET ?? (app.dev ? DEVELOPMENT_SECRET : undefined)
if (cookieSecret === undefined) throw new Error('COOKIE_SECRET must be set outside development')
app.install(Cookies, { secrets: [cookieSecret] })
app.get('/theme', (ctx) => {
  const cookies = cookiesOf(ctx)
  cookies.setSigned('theme', 'dark', { maxAgeSeconds: 86_400 })
  return { before: cookies.getSigned('theme') ?? null }
})
```

| Key | Default | Meaning |
|---|---|---|
| `secrets` | none | Secrets for signed cookies, each at least 32 bytes. The first signs; all verify, so a secret can be rotated out. Without any, `getSigned` and `setSigned` throw `CookieError` |
| `defaults` | `CookieDefaults`: `Path=/; HttpOnly; SameSite=Lax`, and `Secure` unless the app runs in development | Single attributes to replace; an attribute given as `undefined` keeps the default, so `secure: undefined` cannot switch `Secure` off |

`cookiesOf(ctx)` returns the request's `CookieJar`: `get`, `getSigned`, `set`, `setSigned` and `delete`. `get` reads what the browser sent and does not see a cookie set in the same request. Every cookie set during the request is written as its own `Set-Cookie` header. A name or attribute that is not valid, `SameSite=None` without `Secure`, and a value that cannot be encoded throw `CookieError`. Phase: `setup`. `Session` does not need this plugin; it uses the same cookie functions directly.

## Forms

Form bodies and file uploads, as body codecs for `ContentNegotiation`.

```ts
import { Kovex, route, t } from '@kovex/core'
import { ContentNegotiation, jsonCodec } from '@kovex/core/content-negotiation'
import { UploadDefaults, Uploads, fileField, formCodec, multipartCodec } from '@kovex/core/forms'
import { Validation } from '@kovex/core/validation'

const app = new Kovex()
app.install(ContentNegotiation, { codecs: [jsonCodec, formCodec(), multipartCodec()] })
app.install(Validation, { coerce: true })
app.install(Uploads, { maxConcurrent: 16 })

const signUp = route({ body: t.Object({ name: t.String(), age: t.Integer() }) })
app.post('/sign-up', signUp, (ctx) => ({ name: ctx.body.name, age: ctx.body.age }))

const upload = route({ bodyLimit: UploadDefaults.bodyLimit, body: t.Object({ document: fileField({ maxBytes: 5_000_000, types: ['application/pdf'] }) }) })
app.post('/documents', upload, (ctx) => ({ filename: ctx.body.document.filename, size: ctx.body.document.size }))
```

| Name | Default | Meaning |
|---|---|---|
| `formCodec({ maxFields })` | `maxFields` 1000 (`FormDefaults`) | Parses `application/x-www-form-urlencoded`; a parameter such as `charset=UTF-8` is ignored. Every value is text, so `Validation` converts it as it converts a query string. A repeated name becomes a list. The `_csrf` field is left out of the body, so `unknownKeys: 'reject'` does not refuse a form that carries its token |
| `multipartCodec({ maxFiles, maxFields, maxPartHeaderBytes })` | 10 files, 1000 fields, 8 KiB (`MultipartDefaults`) | Parses `multipart/form-data` held in memory. A text part is a string; a file part is an `UploadedFile` (`filename`, `contentType`, `size`, `data: Buffer`), and `data` is a view into the request body, which S3's `PutObject` takes as it is. A file name is read as UTF-8, reduced to its last segment, and refused when it holds a control or direction-changing character |
| `fileField({ maxBytes, types })` | any size and type | A body field that must be an uploaded file. A larger file or a type outside `types` fails validation. The content type is what the client declared, not proof of what the bytes are |
| `UploadDefaults.bodyLimit` | 25 MiB | A value for `route({ bodyLimit })`. The default body limit stays 1 MiB, so only a route that asks accepts an upload |
| `Uploads({ maxConcurrent })` | 16 | Multipart requests handled at once on routes whose body holds a `fileField`; the next is answered 503 with `Retry-After: 1`. A route without a file field is not counted |

A malformed form or multipart body is answered 400 (`MALFORMED_BODY`) by `ContentNegotiation`. A key such as `__proto__`, a body over a count limit, and a part that repeats a header are refused the same way; the reply never echoes a client value. `Uploads` counts a request from the start of the pipeline to its reply, and a body still arriving is not counted; that body is bounded by the route's body limit. Uploads are held in memory, so a route that takes 25 MiB bodies can hold `maxConcurrent` times that. Phase: `setup` (`Uploads`).

## Session

A session id in a signed cookie, its data in a store, and CSRF protection.

```ts
import { Kovex, route } from '@kovex/core'
import { Auth } from '@kovex/core/auth'
import { Session, createSessionStrategy, csrfTokenOf, logIn, logOut, sessionOf } from '@kovex/core/session'

const app = new Kovex()
const DEVELOPMENT_SECRET = 'a-development-secret-of-at-least-32-bytes' // published here: never used outside development
const sessionSecret = process.env.SESSION_SECRET ?? (app.dev ? DEVELOPMENT_SECRET : undefined)
if (sessionSecret === undefined) throw new Error('SESSION_SECRET must be set outside development')
app.install(Session, { secrets: [sessionSecret] })
app.install(Auth, { strategies: [createSessionStrategy()] })

app.post('/login', (ctx) => {
  logIn(ctx, { subject: 'ada', claims: {} })
  return { ok: true }
})
app.post('/logout', (ctx) => { logOut(ctx); return { ok: true } })
app.get('/me', route({ auth: true }), (ctx) => ({ me: ctx.state.principal }))
app.get('/csrf', (ctx) => ({ token: csrfTokenOf(ctx) }))
app.get('/visits', (ctx) => {
  const visits = (sessionOf(ctx).get('visits', (value): value is number => typeof value === 'number') ?? 0) + 1
  sessionOf(ctx).set('visits', visits)
  return { visits }
})
```

| Key | Default | Meaning |
|---|---|---|
| `secrets` | required | Secrets that sign the session cookie, each at least 32 bytes; the first signs, all verify |
| `store` | `MemorySessionStore`, 10,000 sessions | A `SessionStore` (`get`, `set`, `replaceIfPresent`, `moveIfPresent`, `delete`; the two conditional writes must be atomic). The memory store is for one process and development: it keeps and returns copies, is lost on restart and is not shared between instances. When full it evicts the least recently used anonymous session (one `csrfTokenOf` created, with no signed-in principal) first, and a signed-in one only when no anonymous one is left, so a flood of anonymous visitors cannot push out signed-in users. A shared store must bound anonymous sessions itself, for example with a shorter ttl for anonymous sessions |
| `cookieName` | `kovex.sid` | Name of the session cookie |
| `ttlMs` | 24 hours | How long a session lives after it was last written |
| `cookie` | `Path=/; HttpOnly; SameSite=Lax`, `Secure` unless in development | `domain`, `path`, `secure`, `sameSite` |
| `csrf` | `true` | Refuse an unsafe request that carries a session cookie without the session's token |

`logIn(ctx, principal)` signs the caller in under a new session id, so an id known before the login is of no use, and drops the CSRF token of the old id. `logOut(ctx)` deletes the session and clears the cookie. `createSessionStrategy()` is an `Auth` strategy, so `route({ auth: true })` works for cookies as for tokens, and the OpenAPI document lists the cookie as an API key. It reads the cookie name from the `Session` plugin, so `Session` is installed before `Auth`; the other order is refused at install. A cookie that is absent, unsigned, forged or names a session the store no longer holds gives a new, empty session. The session cookie is written only when the session changed.

**CSRF.** A request whose method is not `GET`, `HEAD`, `OPTIONS` or `TRACE`, and that carries the cookie of a live session, must present the session's token in the `x-csrf-token` header or the form field `_csrf`, or it is answered 403 (`CSRF_REJECTED`). `csrfTokenOf(ctx)` returns the token and creates it on first use, so a page fetches it and sends it back. The token is never read from the query string or a JSON body. A request with no live session is not refused unless the browser marks it cross-site (`Sec-Fetch-Site: cross-site`), so a login form posted after expiry still starts a new session and a cross-site form cannot sign a visitor in. A request to a path or method no route serves is answered 404 or 405, not 403. CSRF covers matched routes only, as `Auth` does: an unsafe request to an unknown path or a known path with the wrong method is answered 404 or 405 before any handler runs, so the built-in plugins cannot write there, but a custom `app.intercept` handler that changes state for an unmatched unsafe request is not protected and must check the token itself or be a route. A request the browser marks same-site (`Sec-Fetch-Site: same-site`, for example from a sibling subdomain) with no live session passes, so that login works across subdomains; a sibling subdomain you do not control could start a login. Tokens are compared in constant time. The check runs in the `security` phase, before the body is parsed. Phase of the session itself: `setup`.

**Measured cost.** On 2026-11-21 (Apple M2 Pro, Node 22.18.0, one-minute load average 6.5 to 8.2 during the run, 7.1 before and 7.3 after) a `GET /users/:id` with `Session` installed and a valid session cookie, one store read per request, reached a median of 37,471 requests per second against 47,638 for the same route without it: -21.3 percent. The spread of the five session runs was 9.2 percent, so treat the figure as indicative. A request without a session cookie, or one that does not change the session, writes nothing to the store. See `docs/benchmarks.md`.

## Static

Static files and single-page frontends, served for a request that no route took.

```ts
import { Kovex } from '@kovex/core'
import { Static } from '@kovex/core/static'

const app = new Kovex()
app.install(Static, { root: 'public', spa: { exclude: ['/api'] } })
```

| Key | Default | Meaning |
|---|---|---|
| `root` | required | The folder served; it must exist at install, otherwise `StaticConfigError` |
| `prefix` | `/` | Only paths under it are served, and it is not part of the file path |
| `index` | `index.html` | The file a directory request serves |
| `spa` | off | `true` or `{ index, exclude }`: an unknown page that a browser asks for gets the index. `exclude` lists prefixes that keep their 404 |
| `immutable` | `isFingerprintedAsset` | Which paths may be cached for a year |
| `fileSystem` | the Node file system | A `StaticFileSystem`, to serve from somewhere else or to test |

Routes always win: the plugin acts only when no route matched, for `GET` and `HEAD`. The path is decoded once; a malformed escape, a null byte, a `..` segment, a segment that starts with `.`, a backslash and a symlink that leads out of `root` are refused, and the answer is the kernel's 404, which reveals nothing. A query string is ignored. A reply carries `content-type`, a weak `etag`, `last-modified` and `cache-control`: `public, max-age=31536000, immutable` for a fingerprinted file (under `/assets/`, with a name part of 8 or more letters, digits or `_` that holds a digit, such as `index-B3k9xq2L.js`) and `no-cache` for everything else, `index.html` included. A matching `If-None-Match`, or an `If-Modified-Since` at or after the file time, gets 304. A file up to 64 KiB is read and sent with its length; a larger one is streamed, which needs the default transport. Under the opt-in own HTTP server (`@kovex/core/server`), a file over 64 KiB cannot be sent, because that server does not stream; use the default transport. The SPA fallback needs `GET`, an `Accept` that lists `text/html`, and no file extension in the last segment. Phase: `fallback`, so `SecurityHeaders`, `Cors` and `Compression` apply to a static reply.

A name that starts with a dot is never served, so `/.well-known/...` answers 404. A route on the same path always wins, so an app that needs `/.well-known/security.txt` or an ACME challenge registers a route for it. The real path of `root` is resolved on the first request and kept: if `root` is later replaced by a symlink to another folder, such as a deploy that swaps the current release folder, every file answers 404 until the process restarts. Restart the process after the swap, or point `root` at the stable real path. A file under `/assets/` whose name has a part of 8 or more letters, digits or `_` with at least one digit is cached for a year, and a name that only looks like a hash, such as `/assets/report2024.pdf` or a date-stamped name, gets the same cache, so do not put a file that changes under `/assets/` with such a name. `root` must be a folder: the install check only tests that the path exists, so a file path installs, but then only `/` answers (with that file) and every other path answers 404.

**Measured cost.** On 2026-11-21 (Apple M2 Pro, Node 22.18.0, load 6.5 to 8.2, 7.1 before and 7.3 after) `GET /assets/app-3f9a1c2b.js`, a 931-byte file, was answered at a median of 12,819 requests per second (spread 6.7 percent), which includes a `stat`, a read and a `realpath` check per request, with no cache in front of the file system. The route is not the JSON route of the other rows, so the figure is not a percentage cost. See `docs/benchmarks.md`.

## Errors a plugin answers with

A plugin's refusal is written in the app's error body (`problem+json` unless the app sets `errorBody`), and keeps its headers. A client that prefers `text/html` gets the status and those headers with an empty body.

| Plugin | Status | `code` | On which routes |
|---|---|---|---|
| `Validation` | its `status` option (422 by default) | `VALIDATION_FAILED`, the failures under `details` | routes that declare `params`, `query` or `body` |
| `ContentNegotiation` | 400 | `MALFORMED_BODY` | every route |
| `ContentNegotiation` | 406 | `NOT_ACCEPTABLE` | routes with a `response` schema, unless `accept` is ignored |
| `ContentNegotiation` | 415 | `UNSUPPORTED_MEDIA_TYPE` | routes with a `body` schema |
| `Auth` | 401 | `UNAUTHORIZED` | routes with `auth: true` |
| `RateLimit` | 429 | `RATE_LIMITED` | every route |
| `Health` | 503 | `OVERLOADED` | every route but the two health paths |
| `Session` | 403 | `CSRF_REJECTED` | routes whose method is not `GET`, `HEAD`, `OPTIONS` or `TRACE` |
| `Uploads` | 503 | `UPLOADS_BUSY` | routes whose `body` holds a `fileField`, with `Retry-After: 1` |

With `Docs` installed these statuses appear on the operations they apply to.

The declaration is also what lets the status through. With the default `responses: 'enforce'`, a route that has a contract (a `response` map or `errors`) answers 500 with the code `RESPONSE_CONTRACT_VIOLATED` for an error status nobody declared for it, and the log names the route and the status. A reply an interceptor builds itself, without `ctx.fail` or a thrown error, is not checked.

A plugin of your own declares the statuses it can answer with during `install`, and answers through `ctx.fail` so the reply takes the app's shape:

```ts
const Maintenance: Plugin = {
  name: 'maintenance',
  install(app) {
    app.declareError({ status: HttpStatus.ServiceUnavailable, appliesTo: (route) => route.pattern !== '/health' })
    app.intercept('setup', async (ctx, next) => (closed() ? ctx.fail(new HttpError(HttpStatus.ServiceUnavailable, 'Closed for maintenance')) : next()))
  }
}
```

`declareError` throws `RangeError` for a status outside 400 to 599. Without `appliesTo` the status is listed on every route.

## Capabilities

A route that declares a `body`, `query` or `params` schema, or `auth: true`, needs something to act on it. A plugin says it does so with `app.provide(Capability.X)`, and `listen()` fails with a message naming each route and what it lacks when nothing provided it.

| `Capability` | Provided by | Needed by |
|---|---|---|
| `BodyParsing` | `ContentNegotiation` | a `body` schema |
| `Validation` | `Validation` | a `body`, `query` or `params` schema |
| `Auth` | `Auth` | `auth: true` |

An app that enforces `auth: true` with its own interceptor calls `app.provide(Capability.Auth)`. `provide` takes a `Capability`, so a misspelt name does not compile. `Capability` is exported from `@kovex/core`.

## Order and combination

Interceptors run by phase, then by install order within a phase. A typical production set:

```ts
import { Kovex } from '@kovex/core'
import { Health } from '@kovex/core/health'
import { Metrics } from '@kovex/core/metrics'
import { SecurityHeaders } from '@kovex/core/security-headers'
import { Cors } from '@kovex/core/cors'
import { RateLimit } from '@kovex/core/rate-limit'
import { Auth, createApiKeyStrategy } from '@kovex/core/auth'

const app = new Kovex()
app.install(Health)
app.install(Metrics, { auth: true })
app.install(SecurityHeaders, { strictTransportSecurity: 'max-age=31536000' })
app.install(Cors, { origin: 'https://app.example.com' })
app.install(RateLimit, { max: 300, windowMs: 60_000, trustProxy: 1 })
app.install(Auth, { strategies: [createApiKeyStrategy(keys)] })
```

`RateLimit` and `Auth` share the `security` phase, so their install order is their run order. Install `Auth` after `RateLimit`: a failed credential must count against the limit, and with `Auth` first a 401 is answered before the limiter sees the request, so guessing credentials is never slowed. `trustProxy: 1` is for one load balancer in front of the application; leave it out when clients connect directly.

Install `Compression` before `Static`. Both run in the `fallback` phase, and `Static` answers a file without passing the request on, so with `Static` first a static file is never compressed. Installing `Compression` after `Static` logs one warning.

See [`deployment.md`](deployment.md) for container and orchestrator use.
