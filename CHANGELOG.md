# Changelog

All notable changes to Kovex are recorded here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

From the first release on, each version's changes are in `packages/core/CHANGELOG.md`, `packages/build/CHANGELOG.md` and the GitHub Releases. This file keeps the notes for `0.1.0`.

## Unreleased

### Core

- A request body is copied into one buffer the transport owns, on both transports, so a body sent in tiny TCP segments is held near its own size. Before, each segment kept about 200 bytes of heap, and a body under 1 MiB sent one byte at a time could hold over 100 MiB.
- A request body's storage is sized from the bytes that arrived, starting at 4 KiB or the first chunk's power of two and doubling, never past its declared length or limit, so a client that declares a body and sends none of it holds no body memory. A body whose storage cannot be allocated is reported to `onError` and answered 500 on both transports, instead of an unhandled rejection on the default transport and a 400 on the own server.
- A request whose target is in absolute form (`GET http://example.test/thing`, as a proxy sends it) is routed by its path, and held to that route's body limit, on both transports, instead of answering 404 on the default transport and 400 on the own server.
- The default transport answers a request with more than `maxHeaders` header fields 431, two `Host` fields 400, and an HTTP version other than 1.x 505, each with `Connection: close` and without a `100 Continue`, as the own server does. Before, `node:http` dropped every field past the limit without a word, so padding could push a proxy's appended `X-Forwarded-For` out and let a client choose its own rate-limit key; it kept the first `Host` of two, and served an `HTTP/2.0` request line. A `maxHeaders` that is not a positive safe integer (`NaN`, `Infinity`, `0`, a negative number or a fraction) is refused with a `RangeError` when the default transport is built, at `listen()`; before, `NaN`, `Infinity` and `0` turned the field limit off.
- JWT verification refuses a token whose header has `crit` and a token whose signature is not the canonical base64url encoding of its bytes.
- `inject(app, request)` from `@kovex/core/testing` answers a request through the app's handler without opening a socket, for tests. It applies no transport limits, so a route's own `route({ bodyLimit })` is not applied. It lower-cases reply header names and drops the body of a HEAD, 204 or 304 reply, as the wire does, but keeps a handler's own `Content-Length` and `Transfer-Encoding`, which the wire replaces, and returns the status, every header value, the body bytes, and `text()` and `json()`.
- An `AuthStrategy`'s `scheme` may be a function of the app, and the session strategy uses one, so a session strategy that is spread or wrapped (`{ ...createSessionStrategy(), name }`) keeps its OpenAPI cookie scheme and its refusal to install before Session.
- `app.bodyLimitFor()` returns the per-route body limit a transport applies.
- A JSON body nested deeper than 64 levels is refused with 400 `MALFORMED_BODY` instead of failing with 500 on a validated route.
- A wildcard segment is the parameter `wildcard`: `ctx.params.wildcard` holds the value it captured, and a `params` schema types it under that key, as in `params: t.Object({ wildcard: t.Integer() })`. A `params` schema key that is not in the route path is refused for every route, and the refusal lists the parameters the path has. A route with both `:wildcard` and `*` is refused at registration.
- A route param is a whole segment named with letters, digits and `_`. Regex constraints (`:id(\\d+)`), optional params (`:id?`), several params in one segment (`:a-:b`) and a `:` inside a static segment throw at registration.
- A route pattern that is refused leaves nothing in the router, so a later route is not refused for a conflict with it. A pattern's own mistake is reported before a conflict with another route.
- `app.get(pattern, spec, handler)` types `ctx` and the return value from the spec on all five verbs. `app.get(pattern, handler)` and `app.route(method, pattern, handler, meta)` keep the untyped form.
- `ctx.route.method` is the method the matched route was registered with. A route stores its method in upper case, and an invalid method, phase or interceptor, or a registration after the app started, is refused by name.
- `ResponseOf<typeof spec, status>` types a handler's return, so the compiler reports extra properties. `ResponseMode` and `ErrorCode.ResponseContractViolated` are exported.
- `response` is a map from status to schema (`response: { 200: User, 404: Problem }`). `Empty` declares a status with no body (`{ 204: Empty }`).
- `responses` defaults to `'enforce'`. On a route with a contract, a reply that differs from it in any way (an undeclared property, a missing or wrong field, an undeclared status) is a 500 with the code `RESPONSE_CONTRACT_VIOLATED`. Error replies are enforced too: the status against what the route, the app and the installed plugins declare, and the body against the error schema. `responses` also accepts `'strip'` and `'off'`.
- A plain return on a route with one declared 2xx status is sent with that status: `response: { 201: User }` sends 201. A route that declares several 2xx statuses answers through `ctx.reply`.
- A handler that returns nothing on a route with a contract and no `Empty` status is a contract violation. A route without a contract gets a silent 204.
- A key in a route spec that `RouteSpec` does not declare does not compile. An application declares its own keys by augmenting `RouteSpec`.
- A custom `ResponseGuard` implements `returned(route, value, converters)` and `replied(route, status, body, converters)`. Each returns the `Reply` to send.
- The default error body always has `code` and `instance`. Validation failures are under `details`.
- `HttpError` takes `code`, `details` and `cause`. `cause` is logged and never sent to the client.
- `new Kovex({ errors: [...] })` and `route({ errors: [{ status: 404, when: UserNotFound, code: 'USER_NOT_FOUND' }] })` map exception classes to a status. Route entries are tried before app entries, and the first match wins.
- `new Kovex({ errorBody: { schema, format } })` gives the app its own error shape. Every error reply is written in it, as `application/json`: thrown errors, 404 and 405, and plugin refusals.
- `app.declareError({ status, appliesTo })` lets a plugin name the error statuses it adds. With `Docs`, each operation lists its error statuses and refers to one shared error schema.
- `ctx.fail(httpError)` builds a plugin's refusal in the app's error shape. `ErrorCode`, `codeForStatus` and `ProblemSchema` are exported.
- `buildOpenApiDocument(routes, info, options)` takes `{ securitySchemes, errors }` as its third argument. A secured operation's `401` comes from the error contract (`app.errorContract()`), not from the schemes.
- A status declared in a route's `response` with a schema other than the error body's, and that is also an error status of the route, stops the app at start-up.
- A route with `auth: true` (including `Metrics { auth: true }`) fails at start-up when nothing provides `Capability.Auth`. `Auth` provides it. An app that enforces `auth: true` with its own interceptor calls `app.provide(Capability.Auth)`.
- A JSON body with a `constructor` key holding an object with a `prototype` key is answered 400, as a `__proto__` key is. A body that names neither key is parsed in at most twice the time `JSON.parse` takes.
- An interceptor that returns something other than a `Reply` is reported at the stage that returned it, and outer interceptors still decorate the 500. A reply converter that returns something other than a `Reply` or `undefined` is a 500, with or without interceptors.
- The 500 that replaces an unsendable reply keeps the reply's `x-request-id` on both transports. The cause goes to `onError`, and an `onError` that throws does not prevent the 500.
- `new Kovex({ runtime })` and `createLogger({ runtime })` take the clock, environment and standard output that core reads (`Runtime`, default: the system's). Plugins read them from `app.runtime`.
- `handler()` is idempotent and may be followed by `listen()`. Configuration calls after `handler()` or `listen()` say so in their message. A failed `listen()` can be retried, and `close()` on an app that never listened runs its shutdown hooks once.
- A configuration call after `close()` throws `Kovex is closed; create a new app`.
- `listen()` called while an earlier `listen()` is still binding throws `Kovex is already listening`. `close()` during a pending `listen()` closes the transport once it has bound, and that `listen()` rejects with `Kovex is closed; create a new app`.
- An interceptor's `next()` does not reject: an error from an inner interceptor becomes a reply that outer interceptors still decorate, so CORS, security and rate-limit headers appear on 4xx and 5xx replies from validation and negotiation.
- Durations use a monotonic clock. `defineConfig` and `ConfigError` validate environment variables against a schema and report every failing key at once.
- A closed schema keeps every reference resolvable when an intersection holds a union of references.
- `ctx.json(body)` sends JSON, also for a string body.
- A missing request part (`params`, `query`, `body`) is reported by its own name.
- `route({ bodyLimit })` sets the largest body one route accepts, in bytes. Both transports apply it before the body is read, and `TransportFactory` receives a `BodyLimitFor` as its second argument.
- `Bytes` (size units for `bodyLimit`) and `JwtConfigError` are exported.
- `parseCookieHeader`, `serializeCookie`, `formField`, `nodeFileSystem` and `resolveStaticPath` are internal and not exported, and `RequestSession` is exported as a type only.
- The helpers `@kovex/build` uses (`formatTag`, `formatClock`, `colorEnabled`, `renderBanner`, `BannerMode`, `routeKey`, `artifactKey`, `schemaFingerprint`) moved from `@kovex/core` to `@kovex/core/internal`, which is not a supported API and may change in any release.
- `Router`, `RouteTable`, `ArtifactStore` and the type `RouteMatch` moved from `@kovex/core` to `@kovex/core/internal`. `composePipeline` and the type `Pipeline` are removed, and the types `InterceptorEntry`, `ErrorToReply`, `ControllerMeta` and `RouteDef` are no longer exported, as no public signature names them. `@kovex/core/server` is experimental and not covered by 0.x stability. It no longer exports `defaultLimits` and exports `BodyFraming` and `BodyFramingKind`, which `HttpParser`'s `ParserEvents` names.
- `DocsUiSource` (with `Local` and `Cdn`), `DocsUiUnavailableError` and the `ui` key of `DocsConfig` are removed: no local Swagger UI bundle ships, so the docs page always loads Swagger UI from the CDN, pinned with subresource integrity.
- Defaults objects are PascalCase `as const` objects: `CookieDefaults` (from `@kovex/core/cookies`, replacing the `cookieDefaults(dev)` function; in development `secure` is off) and `UploadDefaults` (from `@kovex/core/forms`, whose `bodyLimit` replaces `UPLOAD_BODY_LIMIT`), beside `FormDefaults` and `MultipartDefaults` (the `formCodec` and `multipartCodec` limits). The `Retry-After` of a busy `Uploads` is not part of `UploadDefaults`.
- `app.provide(capability)` takes a `Capability`, so a misspelt name does not compile. The type of a `Capability` value is `Capability` (it was `CapabilityName`).
- Every type a public signature names is exported as a type from the entry that uses it, so an app can name it: from `@kovex/core` `HttpErrorOptions`, `LoggerOptions`, `LogFormat`, `JsonValue`, `TraceContext`, `CtxTools`, `StreamOptions`, `HandlerResult`, `ErrorReplies`, `ReplyHeaders`, `ConfigFailure` and the OpenAPI document's parts; `AuthConfig`, `JwtOptions` and `JwtAlgorithm` (auth), `CompressionEncoding`, `CookieJarSettings`, `CorsOrigin`, `DocsConfig`, `LoadSensor` (health), `SessionData` and `Validator` (validation). A guard test keeps it so.
- `createSessionStrategy()` takes no options: it reads the cookie name from the `Session` plugin, so the OpenAPI document cannot name a different cookie. `Session` is installed before `Auth`. Installing `Auth` first used to work and is now refused at install.
- A reply header can hold a list of values and each is sent on its own line, so a reply can set several cookies. `appendHeader(reply, name, value)` adds one, and the transports and `inject` keep every value.
- `BodyCodec.parse(body, contentType)` receives the full `Content-Type`, which multipart needs for its boundary. A codec with `textValues: true` parses a body whose values are all text, and `Validation` converts them as it converts a query string. Cloning leaves a `Buffer` and other non-plain objects alone.
- The default transport closes a silent connection when `headersTimeoutMs` or `requestTimeoutMs` expires, not on Node's 30-second connection check.
- The default transport answers a body over `maxBodyBytes` with 413 and `Connection: close`, sends no `100 Continue` for an oversize `Expect: 100-continue`, and replaces an unsendable reply with a complete 500 (with its own phrase and length) that reports the cause. A client that leaves mid-body gets no answer.
- The default transport calls `server.onError` after it logs the error. `DefaultServerOptions` is exported.
- A `Reply` a handler or an interceptor returns, such as a module constant, is copied for each request, so the headers a plugin adds to it (a session cookie) never reach another request. `ctx.reply(status, shared)` copies it too. A `Reply` built by `ctx.reply` belongs to its request, and a `ReplyConverter` must build a new `Reply` each time.
- Reply header names are lower-case: a header a handler sets in another case (`'Content-Type'`) replaces the default `content-type`, so one `Content-Type` goes out. This holds for `ctx.reply(status, body, headers)` and for a `Reply` the handler returns.
- A header a handler sets by assignment on a `Reply` it built (`const r = ctx.json(body); r.headers['Content-Type'] = …`) keeps the name it was given until the reply is written. Both transports and `inject` then write every name lower-cased with one value per name, the later one winning, so one `Content-Type` goes out. Before, both transports sent two `Content-Type` lines, which `inject` hid. A header name that is not an ASCII token, such as one with the Kelvin sign (which lower-cases to `k`), is refused before it is lower-cased: the wire answers 500 and `inject` rejects. A header named `__proto__` in any case is written as a header.

### Plugins

- Each plugin is imported from its own entry point, `@kovex/core/<name>` (`@kovex/core/cors`, `@kovex/core/validation`, and so on), and the own HTTP server from `@kovex/core/server`. The root `@kovex/core` holds only the kernel, so an app carries only the plugins it imports.
- `Cookies` reads, sets and deletes cookies, several per reply, and signs them with HMAC-SHA256 over the cookie's name and value, under rotating secrets, so a signed value does not verify under another cookie name. A cookie is `Path=/; HttpOnly; SameSite=Lax`, and `Secure` unless the app runs in development, so a login works on `http://localhost`.
- `formCodec()` parses `application/x-www-form-urlencoded` bodies and `multipartCodec()` parses `multipart/form-data`, both as `BodyCodec`s for `ContentNegotiation`. Form values are text, and `Validation` converts them as it converts a query string. A part named `__proto__`, `constructor` or `prototype` is refused, and the `_csrf` field is left out of the body.
- `fileField({ maxBytes, types })` declares an uploaded file in a body schema: a handler receives an `UploadedFile` (`filename`, `contentType`, `size`, `data: Buffer`), and the OpenAPI document shows it as a binary string, and an array of files as an array of binary strings. A file name is read as UTF-8 and reduced to its last segment. A `fileField` inside a union, intersection, nullable, record, tuple or a `$ref` still marks the route as an upload.
- `Uploads` answers 503 with `Retry-After` when more than `maxConcurrent` (16) multipart requests are in flight. `UploadDefaults.bodyLimit` (25 MiB) is a value for `route({ bodyLimit })`.
- `Session` keeps a session id in a signed cookie and its data in a `SessionStore`, with a memory store of 10,000 sessions for one process and development. When full it evicts the least recently used anonymous session first (those `csrfTokenOf` creates), so a flood of anonymous visitors cannot push out signed-in users; a shared store must bound anonymous sessions itself, for example with a shorter ttl. `logIn` issues a new session id, `logOut` ends the session, and `createSessionStrategy()` makes the session an `Auth` strategy, so `route({ auth: true })` works for cookies as for tokens.
- `Session` refuses an unsafe request that carries a session cookie without the session's token in `x-csrf-token` or `_csrf`, with 403 (`CSRF_REJECTED`). `csrfTokenOf(ctx)` returns the token. A request with no live session is not refused unless the browser marks it cross-site (`Sec-Fetch-Site: cross-site`), so a login form posted after expiry still starts a new session and a cross-site form cannot sign a visitor in. An unknown path or method is answered 404 or 405, not 403. CSRF covers matched routes only: a custom `app.intercept` handler that changes state for an unmatched unsafe request is not protected and must check the token itself or be a route. A same-site request (`Sec-Fetch-Site: same-site`) with no live session passes, so a login works across subdomains, and a sibling subdomain you do not control could start a login.
- `Static` serves files and single-page frontends for a request no route took, in the `fallback` phase. It refuses `..`, hidden files and symlinks out of the folder, answers `ETag` and `Last-Modified` validators with 304, caches fingerprinted assets for a year and revalidates everything else, and sends `index.html` for an unknown page that a browser asks for.
- `ContentNegotiation` answers 406 only on routes that declare a `response` schema, and 415 only on routes that declare a `body` schema. Unknown paths are 404 whatever the content type. Schemaless routes receive an unknown media type unparsed. A malformed body keeps the parser error as `cause`.
- `Health` serves liveness at `/health` and readiness at `/ready`. It logs a readiness check that throws as a warning (`readiness check failed`, with `err` and `check`), and still answers 503.
- `Metrics` serves `/metrics` as a hidden route, so `RateLimit` and `Auth` run before it. `Metrics` takes `auth: true` to require a credential from the installed `Auth` strategies; the default is `false`. `RateLimit` counts scrapes, and a route of your own on the scrape method and path fails at registration as a duplicate.
- `RateLimit` takes `trustProxy` as `false` or the number of proxies in front of the application (`1` behind one load balancer). The key is the `x-forwarded-for` entry that many places from the right; the leftmost entry is written by the client and is never used. `trustProxy: true` throws at install.
- `RateLimit` refuses a non-positive or non-integer `max` and a non-positive `windowMs` at install.
- `RateLimit` keys an IPv6 address by its first `ipv6Prefix` bits (default 56, 1 to 128), and a full `MemoryRateLimitStore` evicts the least recently used key instead of sharing one overflow window among new clients. An IPv4-mapped IPv6 address (`::ffff:a.b.c.d`) is keyed as its IPv4 address, so clients behind a dual-stack listener keep separate limits, and eviction takes constant time.
- `RateLimit` configuration errors show `NaN` and `Infinity` as written, and name a missing config.
- `RateLimit`, `Health` and `Metrics` read time from the app runtime, so `new Kovex({ runtime })` controls them. The `Auth` JWT strategy follows the app runtime only when given it: `createJwtStrategy(options, app.runtime)`.
- With `Auth` installed, each `auth: true` operation carries `security` and a `401` response, and the document lists `components.securitySchemes`. `AuthStrategy` takes an optional `scheme`. `KovexBuilder` has `registerSecurityScheme(name, scheme)` and `securitySchemes()`. `buildOpenApiDocument` takes the schemes as `options.securitySchemes`, and the `401` comes from the error `Auth` declares. The types `OpenApiSecurityScheme` and `OpenApiSecuritySchemes` are exported.
- `Compression` is opt-in. On a 1.6 KB JSON reply it roughly halves GET throughput, so it is not installed by default. See `docs/benchmarks.md`.
- `Health` accepts a `liveness` or `readiness` path with a trailing slash (`'/healthz/'`) and answers it like the path without one, also while it sheds load.
- Install `Compression` before `Static`: `Static` answers a file without passing the request on, so a file is not compressed when `Static` comes first. Installing `Compression` after `Static` logs one warning.
- `Compression` uses brotli at quality 4. Quality 4 measured the same as gzip (`docs/benchmarks.md`, 2026-11-16).
- `Compression` rejects an invalid `thresholdBytes` or an unknown encoding at install, with `CompressionConfigError`, which is exported. It passes through replies with `Cache-Control: no-transform` and `206` partial content.
- `SecurityHeaders` does not add a header the handler already set in another letter case (`X-Frame-Options` beside `x-frame-options`).
- A `Vary: *` set by a route is kept as `*`. CORS does not append `Origin` after it.
- The own stack joins repeated `Cookie` request headers with `; ` (RFC 6265), as the default transport does.
- `Uploads` limits only the routes whose body schema holds a `fileField`, and declares its 503 on those routes only. A multipart request to another route takes no slot, and a route with a declared `response` no longer answers 500 `RESPONSE_CONTRACT_VIOLATED` when the slots are full.
- The CSRF token lookup in a form body reads no further than the default form field limit (1000 fields). A token placed after that many fields is not found, and the request is answered 403.

### Command line (@kovex/build)

- `kovex dev` listens on `127.0.0.1` and prints the address it bound, `http://127.0.0.1:<port>`.
- `kovex dev` stops with a usage error when no project root is found. A file saved while the server starts is reloaded once the start ends. A project under a directory named `dist`, `tmp` or `node_modules` hot reloads, `.mts` and `.cts` files are hot, a type checker or watcher that fails is reported, and `SIGHUP` reaches the dev child.
- A `kovex build` bundle gives its CommonJS code a working `require`, so a built server can import a package such as `mysql2`.
- `kovex build` closes the app it loaded, and a failing close does not replace the build error.
- `typescript` is an optional peer dependency of `@kovex/build`.
- `@kovex/core` is a peer dependency of `@kovex/build`, at the version it was packed with, so a project holds one copy of core. Install both: `pnpm add @kovex/core` and `pnpm add -D @kovex/build`. The published manifests no longer carry the repository-only `@kovex/source` export condition.
- A Docker example is in `examples/docker`.
- `kovex dev` serves on the default `node:http` transport, as a built server does, so streamed replies and static files over 64 KiB work in development. `NodeHttpTransport` is exported.
- `kovex dev` loads a CommonJS package that `require`s a `.json` file when `tsx` is also loaded (`node --import tsx`). Before, the import failed with `Cannot read properties of undefined (reading 'exports')`. A CommonJS package imported lazily inside a route loads too.

### Own HTTP server (opt-in)

- `KovexHttpServer` takes `now` for the `Date` header.
- A timeout of `0` disables that timer, and a connection that is closing is dropped when the client stops reading.
- A malformed request, or one that times out, pipelined behind valid requests, is answered (400 or 408) after their replies, and the connection then closes. The replies ahead of it do not carry `Connection: close`. Nothing is answered after a `Connection: close` reply.
- `close()` ends a connection whose handler settles after its reply was sent.
- Keep-alive connections serve any number of requests by default (`maxRequestsPerSocket: 0`). A limit can still be set to recycle connections.
- `limits.maxUriBytes` and `maxPipelined` are own-stack options. Passing them without `transport` throws at construction.

Known limitations are listed in the README.
