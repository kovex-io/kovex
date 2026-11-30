# Kovex architecture

`@kovex/core` is a small framework with one rule: **dependencies point down**. The rule is enforced
by `packages/core/test/architecture.test.ts`, which fails if a file imports from a layer it must not know.

```
 plugins      ContentNegotiation, Validation, Health, Cors, ... (see plugins.md; installed with app.install; may use every layer below)
  │
 app          Kovex (facade), RequestHandler, Pipeline, GracefulShutdown, KovexBuilder, Plugin
  │
 controllers  decorators, @Controller/@Get..., registerControllers, RouteRegistrar
  │
 context      Ctx, Reply + ReplyConverter, parseQuery, Handler
  │
 http         NodeHttpTransport (default), Transport      routing   Router, RouteTable, RouteSpec/route()
  │                                                                                  │
 support      logger, errors (problem+json), HttpStatus / HttpMethod / HttpHeader / MediaType constants
```

Each plugin has a folder under `plugins/` and an entry point of its own (`@kovex/core/cors`); the root entry `@kovex/core` holds only the kernel. A plugin imports another plugin only where `ALLOWED_PLUGIN_IMPORTS` in `architecture.test.ts` lists it.

`server` (`@kovex/core/server`, opt-in own stack: parser, Connection, ConnectionTimers, KovexHttpServer) sits beside `plugins`; the kernel never imports it.

`internal.ts` (`@kovex/core/internal`) holds the helpers `@kovex/build` shares with the core (log formatting, the banner and the artifact keys) and the classes behind `Kovex` (`Router`, `RouteTable`, `ArtifactStore`). It is not a supported API and may change in any release; an app imports from `@kovex/core` and the plugin entries.

Allowed imports: `plugins` → everything below · `support` none · `routing`, `http` → support · `server` → support, http · `context` → support, http, routing ·
`controllers` → support, routing, context · `app` → everything · `index.ts` and `internal.ts` → everything.

## Request lifecycle

```
node:http ─▶ NodeHttpTransport ─▶ RawRequest           (default)
socket ─▶ Connection ─▶ HttpParser ─▶ RawRequest        (opt-in: KovexHttpServer)
            (timers, backpressure,          │
             pipelining queue)              ▼
                                     RequestHandler.handle
                                        1. RouteTable.find        (404 / 405 are thrown and answered like any error)
                                        2. new Ctx(...)           (request id, canonical path, matched route)
                                        3. Pipeline               (interceptors by phase, then the handler)
                                        4. toReply(converters)    (value → Reply)
                                        5. errors → ErrorReplies  (entry → Failure → the app's error body; opaque 5xx unless dev; a browser gets the status with an empty body)
                                        6. Responder.send         (status actually written is logged)
```

The pipeline is sorted once at `listen()`, and each controller method is bound once when `controllers()` is called.
Nothing is looked up through reflection per request.

## Patterns and principles, and where to see them

| Idea | Where | Why it is there |
|---|---|---|
| Facade | `app/app.ts` (`Kovex`) | one small public surface over routing, pipeline, transport and shutdown |
| Middleware / chain of responsibility | `app/request/pipeline.ts` | phased interceptors; each may short-circuit or wrap the reply |
| Plugin (Ktor `install`) | `app/plugin.ts`, `Kovex#install` | features arrive as installable units, not as framework edits |
| Strategy + chain of responsibility | `context/reply.ts` (`ReplyConverter`) | add a result type (Phase 3 serializers) without editing `toReply` |
| Adapter / abstraction | `http/transport.ts` | `Kovex` talks to a `Transport`; `NodeHttpTransport` (`node:http`) is the default, `KovexHttpServer` (own HTTP/1.1 on `node:net`, imported from `@kovex/core/server`) is opt-in, a fake or another server can replace both |
| Dependency inversion | `Transport`, `RouteRegistrar`, `ConnectionConfig`, `ProcessLike` | high-level code owns the interface; low-level code implements it |
| Interface segregation | `app/builder.ts` (`KovexBuilder`), `RouteRegistrar` | plugins are typed to register but not `listen()`/`close()` (a compile-time guarantee only); controller registration needs only `route()` |
| Single responsibility | `RouteTable`, `Pipeline`, `RequestHandler`, `GracefulShutdown`, `ConnectionTimers`, `response.ts`, `query.ts` | each file changes for one reason |
| Open/closed | `ReplyConverter` list, `Plugin`, `Interceptor` | extension points that need no edit to existing code |
| State machine | `server/parser.ts` | framing is a small explicit state machine with strict, smuggling-safe rules |
| Decorator (metadata, not wrapping) | `controllers/decorators.ts` | standard decorators record route definitions on `context.metadata` |

## Default transport: `node:http`

`http/node-transport.ts` maps each `node:http` request to a `RawRequest` and each reply to a `Responder`. Node parses the request head in C, so the transport adds no per-byte work. What the transport adds on top:

- the request body is collected and capped at `maxBodyBytes` (`node:http` has no body limit); an oversized body gets 413
- every buffered response that may carry a body states its `Content-Length`, so it is never sent chunked, including the 500 that replaces a reply whose headers could not be sent; a stream (`ctx.stream`) is chunked by design; a HEAD response states the length its GET would have had. A body over `maxBodyBytes` is answered 413 with `Connection: close`; the rest of the body is read and dropped for up to 4 MiB or 2 seconds (`RefusalDefaults`), then the connection closes, and a request pipelined behind it is not run
- while the server drains, each response says `Connection: close`
- a reply's headers are copied once with every name lower-cased, so a name the handler set in two cases goes out once with the later value, and the handler's `Content-Length` and `Transfer-Encoding` are left out (`http/response-headers.ts`; the own server and `inject` lower-case names through the same function)
- an unsendable header set or a handler that throws becomes a 500

Timeouts, header-size and header-count limits are passed to `node:http`.

On the own server, a timeout option set to `0` disables that timer (`headersTimeoutMs`, `requestTimeoutMs`, `keepAliveTimeoutMs`), and a closing connection is dropped when the client stops reading.

## The own HTTP parser (opt-in: `KovexHttpServer`)

`server/parser.ts` is a 60-line facade. It feeds bytes to the current `ParserState` and asks it what comes next.

| File | Job |
|---|---|
| `byte-input.ts` | a cursor over the received bytes (`take`, `indexOf`, `readText`, `leftover`) |
| `head-parser.ts` | pure functions that turn the request head text into a `RequestHead` and a `BodyFraming`, one rule per function (`rejectObsoleteFolding`, `requireHostForHttp11`, `resolveBodyFraming`, ...) |
| `parser-states.ts` | `HeadState`, `FixedBodyState`, `ChunkSizeState`, `ChunkDataState`, `ChunkTerminatorState`, `TrailerState`: each handles one stage and returns the next state or `NEED_MORE_BYTES` |
| `parse-error.ts` | `HttpParseError` plus named factories (`parseError.bodyTooLarge()`, ...) |
| `limits.ts`, `defaults.ts` | configurable limits and every default value, named |

The framing and smuggling rules are strict by design: ambiguity is rejected, never interpreted.

## No magic values

Numbers other than `0` and `1` appear only in named constants (`const UPPER_SNAKE = ...`) or in the definition files
(`support/http/status.ts`, `support/text/char-code.ts`, `support/text/units.ts`, `http/defaults.ts`). HTTP methods, header names,
media types and protocol tokens exist once, in `support/`. `test/no-magic-values.test.ts` and
`test/no-magic-strings.test.ts` fail the build otherwise.

| Constants | Where |
|---|---|
| `HttpStatus`, `STATUS_TEXT`, `isErrorStatus` | `support/http/status.ts` |
| `HttpMethod`, `HttpHeader`, `HeaderValue`, `MediaType`, `ContentType` | `support/http/http-*.ts`, `support/http/media-type.ts` |
| `CharCode`, `Bytes`, `Duration`, `Radix`, `Encoding` | `support/text/char-code.ts`, `support/text/units.ts`, `support/text/encoding.ts` |
| `HttpVersion`, `LineBreak`, `ContinueResponse`, `SocketEvent` | `http/protocol.ts` |
| `ParserDefaults`, `ServerDefaults` | `http/defaults.ts` |
| `RouteOutcome`, `LogEvent`, `Environment`, `Signal` | `routing/route-outcome.ts`, `support/logging/log-event.ts`, `support/runtime/environment.ts`, `support/runtime/signal.ts` |

## Request validation (plugins)

```ts
app.install(ContentNegotiation)                       // parses bodies by Content-Type, honours Accept
app.install(Validation, { unknownKeys: 'reject', coerce: true, status: 422 })
```

| Step | Phase | Who |
|---|---|---|
| `Accept` check (406, routes with a response schema only), body parsed by `Content-Type` (415 only where a body schema is declared, 400 for a malformed body) | `negotiation` | `ContentNegotiation` |
| `params`, `query`, `body` checked against the route spec's TypeBox schemas, coerced and stored on `ctx` | `validation` | `Validation` |

- A route that declares a schema while nothing enforces it fails at `listen()` (capability check), so the types of `ctx.params`, `ctx.query` and `ctx.body` can never claim validation that did not run.
- `Validation` works on a clone (TypeBox `Convert`/`Clean` mutate in place) and accepts a coerced value only when it prints back as the original text, so `"007"`, `"1e3"` and `""` are rejected for integer params.
- Failures are written in the app's error body with code `VALIDATION_FAILED` and, as `details`, a list of `{ in, path, message }`; submitted values are never echoed. A request that explicitly prefers `text/html` (a browser) gets the status with an empty body and no content type, so the browser shows its own error page; in development the detail is logged to the console.

### The response contract

A route's `response` map and its error entries are its contract. `app/contract/contract-guard.ts` holds the three `responses` modes as policies behind one `ResponseGuard` (`context/response-guard.ts`), which the request handler asks for the `Reply` of a returned value and `ctx.reply` asks for the `Reply` of a status and body.

| Mode | Policy | What it does to a declared body |
|---|---|---|
| `enforce` (default) | `EnforcePolicy` | checks it against the closed schema (`app/contract/closed-schema.ts`: every object refuses undeclared properties); any difference is a 500 |
| `strip` | `StripPolicy` | copies it and removes undeclared properties; it sends what `toJSON` returns and applies a `toJSON` nested in what it returns, so a field a class hides in its `toJSON` stays hidden |
| `off` | `offPolicy` | nothing |

`enforce` and `off` serialise the handler's value with `JSON.stringify`, which calls `toJSON` once and does not call the `toJSON` of an object that `toJSON` returns; `strip` differs from them on this one point, so in `enforce` and `off` such a nested field can be sent. A class that holds secrets must not rely on `toJSON` alone: return a plain object from the handler, or declare only the fields that may be sent.

- Validators are compiled on the first reply of each schema and cached. `kovex build` generates none: the measured cost of `enforce` is 1 percent (`docs/benchmarks.md`).
- Error replies pass through `context/error-replies.ts`, which asks an `ErrorReplyCheck` (`app/contract/error-reply-check.ts`) whether the route lists the status and whether the formatted body fits the error schema. A failure is replaced by the violation 500 in the app's error shape; when that body does not fit either, the reply is a 500 with no body.
- Only failing paths are logged, never values.

## Routes, replies and time

- A route stores its method in upper case (`HttpMethod`), whatever case it was registered with. An invalid method, phase or interceptor, or a registration after the app has started, is refused by name.
- `ctx.json(body, status?)` always sends `application/json`, a string or `null` body included. A plain returned string is still sent as text.
- The OpenAPI document (`openapi/document.ts`) lists every `:param` of a pattern as a path parameter. A final `*` is the path parameter `{wildcard}`. The router stores its value as `params.wildcard`, and a `params` schema types it under the same key. A `params` schema key that is not in the pattern is refused when the route is registered, for a controller route as for any other.
- Time comes from `app.runtime` (`Runtime`): `now` for wall-clock reads and a monotonic clock for durations. `RateLimit`, `Health` and `Metrics` read it, so one `new Kovex({ runtime })` controls all of them in a test. The `Auth` JWT strategy reads it only when given `app.runtime` as the second argument of `createJwtStrategy`; otherwise it uses the system clock. The `clock` option of `RateLimit` and of the JWT strategy still overrides it for that plugin.

## Where new work goes

- **Other body formats:** register more `BodyCodec`s; response format negotiation is not built yet.
- **Swagger (Phase 4):** a plugin reading `KovexBuilder#routes()`; no core change.
- **Security (Phase 5):** built as plugins using the `security` phase (see [`plugins.md`](plugins.md)); response and parser limits already live in `http/`.
- **Another server:** implement `Transport` and pass `transport: (handler) => ...` to `new Kovex(...)`.
