# Kovex

A backend framework for Node that is **pleasant to develop with and light**, and that does its work at build time where it can.

> **Status: pre-alpha.** Kovex is not on npm yet, and the API can still change. Node 22.18 or newer is required.

## Why Kovex

| | |
|---|---|
| **Better developer experience** | Save a file and the running server shows the change, with no manual restart. A bad edit never takes the server down. Type errors are printed beside the server as you type. |
| **Work done early** | Work is done once at build time when it can be. `kovex build` imports your real app, reads its routes and schemas, and generates validators. A missing or inapplicable artifact falls back to the generic path and gives the same answer. Kovex serves fewer requests per second than raw `node:http` today; the figures and caveats are in [`docs/benchmarks.md`](docs/benchmarks.md). |
| **Light** | A small core with one runtime dependency (TypeBox) and one bundled output file. New capability arrives as a plugin. |

The full goals, and what we will not do, are in [`docs/NORTHSTAR.md`](docs/NORTHSTAR.md).

## Quick start

```sh
pnpm add @kovex/core
pnpm add -D @kovex/build    # the kovex command line
```

Until Kovex is published, work from a clone of this repository instead (see [Development](#development)). The examples under `examples/` run as they are.

Save this as `src/app.ts`:

```ts
import { Kovex, HttpError } from '@kovex/core'

const app = new Kovex()

app.get('/hello', () => ({ message: 'hello from Kovex' }))
app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
app.get('/fail', () => { throw new HttpError(409, 'conflict example') })

export default app
```

```sh
pnpm exec kovex dev src/app.ts                 # live loop on http://127.0.0.1:3000
pnpm exec kovex build src/app.ts --out dist    # one bundled file
node dist/server.mjs                           # the built file; listens on PORT, or 3000
```

`kovex build` typechecks the whole project first, so it needs TypeScript and the Node types (`pnpm add -D typescript @types/node`) and a `tsconfig.json` beside `package.json` that lists them. Under the TypeScript 7 defaults no ambient types are loaded, so without `"types": ["node"]` the first build fails its type check. `--no-typecheck` skips the check.

```json
{
  "compilerOptions": {
    "strict": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "types": ["node"],
    "target": "ES2023",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "skipLibCheck": true
  },
  "include": ["src"]
}
```

 The entry's default export is the app, and the entry does not call `app.listen()`: `kovex dev` and the built server do. To start the app yourself, import it in a second file and call `await app.listen(port)` there.

A route pattern is made of whole segments: static text, `:name` (letters, digits and `_`, not starting with a digit) or a final `*`. Regex constraints (`:id(\\d+)`), optional params (`:id?`) and several params in one segment (`:a-:b`) are not supported and are refused when the route is registered.

Returned values become JSON replies.

### Errors

A handler throws; an entry says which status the exception becomes. Entries are plain values, so one constant serves many routes.

```ts
import { Kovex, HttpStatus, route, type ErrorEntry } from '@kovex/core'

class UserNotFound extends Error {}
class VersionConflict extends Error {}
const userNotFound: ErrorEntry = { status: HttpStatus.NotFound, when: UserNotFound, code: 'USER_NOT_FOUND' }

const users = new Map<string, { id: string }>()
function findUser(id: string): { id: string } {
  const user = users.get(id)
  if (user === undefined) throw new UserNotFound()
  return user
}

const app = new Kovex({ errors: [{ status: HttpStatus.Conflict, when: VersionConflict }] })   // every route
app.get('/users/:id', route({ errors: [userNotFound] }), (ctx) => findUser(ctx.params.id))     // this route
```

- An exception is matched with `instanceof`. The route's entries are tried first, then the app's, each in the order written; the first match wins. `when` takes one class or a list. An entry may also set `message` (sent in place of the exception's own) and `description` (shown in the API document).
- `HttpError` carries its own status, so `when` may not name it; such an entry, or a status outside 400 to 599, stops the app at start-up.
- Anything else thrown, including a value that is not an `Error`, is a 500.
- By default the body is `application/problem+json` (RFC 9457): `type`, `title`, `status`, `code`, `instance`, `detail`, and `details` when the error has any (a validation failure lists `{ in, path, message }` there). `code` is the entry's, or the status's reason phrase in upper snake case (`CONFLICT`).
- In production a 5xx never carries the exception's message, only the entry's `message` or the reason phrase. In development it also carries the stack.
- A client whose `Accept` prefers `text/html` gets the status with an empty body, so a browser shows its own error page.

An app that wants its own error shape gives a schema and a formatter. Every error reply is then written in it as `application/json`: mapped exceptions, `HttpError`, 404 and 405 from routing, and every refusal by a plugin.

```ts
const app = new Kovex({
  errorBody: {
    schema: t.Object({ code: t.String(), message: t.String() }),
    format: (failure) => ({ code: failure.code, message: failure.message })
  }
})
```

With `Docs` installed, each operation lists the error statuses it can send (its entries, the app's, the ones installed plugins add, and 500), all referring to the one error schema. A status is either an error status or declared in `response` with another schema, never both; the app refuses to start otherwise.

### Validation and controllers

```ts
import {
  Kovex, Controller, Get, Post, route, t, HttpStatus, type Ctx
} from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'
import { Validation } from '@kovex/core/validation'

const CreateUser = t.Object({ name: t.String({ minLength: 1 }), email: t.String({ format: 'email' }) })
const createUser = route({ summary: 'Create a new user', body: CreateUser })
const getUser = route({ summary: 'Get user by ID', params: t.Object({ id: t.Integer({ minimum: 1 }) }) })

@Controller('/users')
class UserController {
  @Get('/:id', getUser)
  async get(ctx: Ctx<typeof getUser>) {
    return { id: ctx.params.id }
  }

  @Post('/', createUser)
  async create(ctx: Ctx<typeof createUser>) {
    return ctx.reply(HttpStatus.Created, ctx.body)
  }
}

const app = new Kovex()
app.install(ContentNegotiation)
app.install(Validation, { unknownKeys: 'reject', coerce: true })
app.controllers([UserController])
await app.listen(3000)
```

Request `params`, `query` and `body` are checked against the TypeBox schemas, coerced, and typed from the same schema. Failures are `problem+json` with a list of `{ in, path, message }`, and submitted values are never echoed.

### The response contract

A route's `response` is a map from status to body schema. It is the route's contract: the OpenAPI document lists it, the compiler types the handler from it, and the running app answers nothing else.

```ts
import { Kovex, Empty, route, t } from '@kovex/core'

const User = t.Object({ id: t.String(), name: t.String() })
const Accepted = t.Object({ job: t.String() })

const getUser = route({ params: t.Object({ id: t.String() }), response: { 200: User } })
const createUser = route({ response: { 201: User, 202: Accepted } })
const deleteUser = route({ response: { 204: Empty } })

app.get('/users/:id', getUser, (ctx) => ({ id: ctx.params.id, name: 'Bo' }))             // sent as 200
app.post('/users', createUser, (ctx) => ctx.reply(202, { job: 'import-7' }))              // two 2xx: say which
app.delete('/users/:id', deleteUser, () => undefined)                                     // 204, no body
```

- The spec is the second argument, `app.get(pattern, spec, handler)`, so `ctx` and the return value are typed from it without an annotation. `app.get(pattern, handler)` remains for a route without a contract.
- A plain `return` takes the status of the one 2xx the route declares: `response: { 201: User }` and `return user` send 201.
- A route that declares several 2xx statuses must answer through `ctx.reply(status, body)`; a plain return does not compile.
- `Empty` declares a status with no body. Its handler returns nothing, and `ctx.reply(204)` takes no body.
- `ctx.reply` accepts only the statuses of the map, each with the body its schema describes.
- A route with neither `response` nor `errors` has no contract. Nothing about its replies is checked, and a handler that returns nothing answers 204.

What happens at run time is the `responses` option of `new Kovex(...)`:

| `responses` | A reply that fits | An undeclared property | A missing or wrong field | An undeclared status |
|---|---|---|---|---|
| `'enforce'` (default) | sent as it is | 500 | 500 | 500 |
| `'strip'` | sent | removed | sent | sent |
| `'off'` | sent | sent | sent | sent |

Under `'enforce'` any difference from the contract is a 500 with the code `RESPONSE_CONTRACT_VIOLATED`. The log line names the route, the status and the paths that failed, never the values. Error replies are held to the contract too: a thrown `HttpError` whose status the route does not list (in `response`, in its `errors`, the app's, or what an installed plugin declares) is answered 500, and so is an error body that does not fit the app's error schema. A property whose value is `undefined` counts as absent. A value is checked as the handler returned it, so a `Date` where the schema says string fails; convert it in the handler.

Two cases answer 500 under `'enforce'` and are easy to meet:

- `ctx.json(body)` sends 200 unless it is given a status. On a route whose only success is 201 that is an undeclared status: write `ctx.json(body, 201)`, `ctx.reply(201, body)` or a plain `return body`.
- A status listed only in `errors` is reached by throwing the error it maps. `ctx.reply(404, ...)` and `ctx.json(body, 404)` are refused unless 404 is also a key of `response`.

A `responses` value other than the three above is refused when the app is created.

`'strip'` sends what `toJSON` returns and applies a `toJSON` nested in what it returns, so a field a class hides in its `toJSON` stays hidden, including when `toJSON` returns another class instance whose own `toJSON` hides fields. `'enforce'` and `'off'` follow `JSON.stringify`, which calls `toJSON` once and does not call the `toJSON` of an object that `toJSON` returns, so such a nested field can be sent there; `'strip'` differs from them on this one point. A class that holds secrets must not rely on `toJSON` alone: return a plain object from the handler, or declare only the fields that may be sent.

`'enforce'` costs about 1 percent of throughput on a route with a contract, and `'strip'` 15 to 20 percent because it copies each reply (measured 2026-11-18, see `docs/benchmarks.md`).

**What the compiler does not see.** TypeScript reports an extra property only on an object literal written where a type is expected. That covers the body given to `ctx.reply`. It does not cover a plain `return { ... }`, whose type is inferred first and then compared, nor a value that comes from elsewhere, such as a database row: both are checked for missing and wrong fields, not for extra ones. The run-time check catches them. To have the compiler catch them as well, annotate the return type with `ResponseOf`:

```ts
import { type ResponseOf } from '@kovex/core'

app.get('/users/:id', getUser, (ctx): ResponseOf<typeof getUser, 200> => ({ id: ctx.params.id, name: 'Bo' }))
```

**Keys of your own.** The spec object is checked against `RouteSpec`, so a misspelt key (`sumary`) does not compile. An application that reads its own key from `ctx.route.meta` declares it once:

```ts
declare module '@kovex/core' {
  interface RouteSpec { auditTag?: 'billing' | 'identity' }
}
```

## The request context

`ctx` is built for each request:

- `ctx.id` is the request id: the incoming `x-request-id` when it is 1 to 64 characters of `A-Za-z0-9._-`, otherwise a new UUID. Every reply carries it in `x-request-id`, and `ctx.log` lines carry it as `id`.
- `ctx.ip` is the peer address of the socket, or `undefined`. It never reads `x-forwarded-for`; behind a proxy, `RateLimit` takes `trustProxy` for that (see `docs/plugins.md`).
- `ctx.stream(source, { status, contentType })` replies with a `Readable` or an async iterable of bytes, sent as it is produced without a `Content-Length`. The status defaults to 200 and the type to `application/octet-stream`. It works on the default transport only; the opt-in own server throws. A source that fails after the head is sent is reported to `onError` and the connection is destroyed, and a client that leaves destroys the source.

```ts
app.get('/export', (ctx) => ctx.stream(createReadStream('export.csv'), { contentType: 'text/csv' }))
```

- `ctx.log` logs with the request id; the access log, log format and `defineConfig` for environment variables are in `docs/deployment.md`.

## Testing

`inject` from `@kovex/core/testing` answers a request through the app's handler without opening a socket. It applies no transport limits (no body limit, no timeouts), so a route's own `route({ bodyLimit })` is not applied.

```ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '@kovex/core'
import { inject } from '@kovex/core/testing'

test('a user is found by id', async () => {
  const app = new Kovex()
  app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
  const response = await inject(app, { path: '/users/7' })
  assert.equal(response.status, 200)
  assert.deepEqual(response.json(), { id: '7' })
})
```

An object body is sent as JSON, `response.headers` keeps every value of a repeated header, and a streamed reply is collected into `response.body`.

## Browser apps

A form post, a file upload that is passed on to S3, a cookie login protected against CSRF, a static frontend and tests without a socket are each one plugin, and an app pays only for the ones it imports. [`examples/web`](examples/web/README.md) is a runnable app that uses all of them:

```sh
pnpm kovex dev examples/web/app.ts     # http://127.0.0.1:3000
```

## Command line

```sh
kovex dev   <entry> [--port 3000]       # live loop: hot reload, crash recovery, type errors beside the server
kovex build <entry> --out <dir>         # type-check, generate artifacts, bundle one file with esbuild
```

The entry's default export is the app, and the entry does not call `app.listen()`: `kovex dev` and the built server do the listening.

`kovex build` first typechecks the whole project with the `tsconfig.json` beside the nearest `package.json`, not only the files the entry reaches, and stops on any error. Narrow `include` in that tsconfig, or pass `--no-typecheck` to skip the check. Swagger UI is served at `/docs` and the OpenAPI document at `/openapi.json` when the `Docs` plugin is installed. It is on in development and off in production unless you turn it on.

`kovex build` also writes `server.mjs.map`; run the server with `node --enable-source-maps dist/server.mjs` to get TypeScript stack traces (see `docs/deployment.md`).

`kovex build` loads the entry with the same loader as `kovex dev`, which follows Node's own rules for TypeScript. A relative import names the file with its extension (`./users.ts`, not `./users` or `./users.js`), and tsconfig `paths` aliases and `.tsx` files are not loaded. Use a relative path instead of an alias.

## Plugins

New capability arrives as a plugin, installed with `app.install(...)`. Each one is documented, with its config, defaults, phase and measured cost, in [`docs/plugins.md`](docs/plugins.md).

- `Health`: liveness and readiness endpoints, with load shedding.
- `SecurityHeaders`: hardening headers on every reply.
- `Cors`: cross-origin requests and preflight.
- `RateLimit`: fixed-window limiting per key.
- `Metrics`: Prometheus metrics and `traceparent` reading.
- `Auth`: route-level authentication with API key and JWT strategies.
- `Compression`: gzip and brotli, opt-in only because it roughly halves GET throughput on a 1.6 KB JSON reply (measured 2026-11-16, see `docs/benchmarks.md`).
- `Cookies`: read, set and sign cookies, several per reply.
- `Forms`: `application/x-www-form-urlencoded` and `multipart/form-data` bodies, `fileField` and `Uploads`, which caps concurrent uploads.
- `Session`: cookie sessions with `logIn` and `logOut`, an `Auth` strategy, and CSRF protection on by default.
- `Static`: static files and single-page frontends, with `ETag` and caching.
- `ContentNegotiation`, `Validation` and `Docs`, shown above; each is imported from its own entry point, such as `@kovex/core/docs`.

Container and orchestrator use is in [`docs/deployment.md`](docs/deployment.md).

## Performance

Numbers, the machine, the method and the caveats are in [`docs/benchmarks.md`](docs/benchmarks.md). The harness and the competitor servers are in [`benchmarks/`](benchmarks/README.md), so anyone can rerun them with `pnpm build` and `pnpm bench`. Kovex measures below raw `node:http` today, the last throughput run was on a busy machine and is indicative only, and we make no "faster than X" claim until others have reproduced a result.

## How it is built

- `packages/core` is `@kovex/core`: the application, routing, the request pipeline, plugins, and the `node:http` transport. Our own `node:net` HTTP server is available as an opt-in transport.
- `packages/build` is `@kovex/build`: the `kovex` CLI, the build, the dev supervisor and the validator generator.
- [`docs/architecture.md`](docs/architecture.md) describes the layers and request lifecycle. [`docs/GUIDELINES.md`](docs/GUIDELINES.md) has the engineering rules, which guard tests enforce.

## Development

```sh
pnpm install
pnpm build                         # once after cloning: the tests and the type check read the built packages
pnpm typecheck && pnpm test      # must be green before every commit
pnpm kovex dev examples/aot/app.ts
```

Requirements: Node 22.18 or newer and pnpm 10. See [`CONTRIBUTING.md`](CONTRIBUTING.md) before opening a pull request.

## Known limitations

Kovex is pre-alpha. These are known today:

- HTTP/1.1 only. There is no TLS and no HTTP/2; put a reverse proxy in front for both.
- The own HTTP server (`KovexHttpServer`, imported from `@kovex/core/server`) is opt-in and experimental; the default is `node:http`. On the own server, the headers and request timeouts keep running while the server has paused reading from a connection (the pipelining limit, or a client that is slow to read), so a pipelined request sent in time can be answered `408`. A request with `Expect: 100-continue` behind a slow handler on the same connection can time out before `100 Continue` is sent. A handler that never settles holds its connection until `close()` reaches its grace period.
- When the own server closes a connection while reads are paused, complete pipelined requests that are still unread can get no reply (RFC 9112 allows this).
- On the default transport, when a pipelined request times out behind a slow handler on the same connection, `node:http` answers `408` and closes the connection; the reply in flight is not sent. The own server sends that reply first.
- `kovex dev`: when a second interrupt reaches only the supervisor process (for example from a process manager), the type checker (`tsc --watch`) can be left running. Ctrl+C in a terminal reaches both.
- `kovex dev` and `kovex build` load TypeScript by Node's own rules: no tsconfig `paths` aliases and no `.tsx` files.
- Uploads are held in memory, and `Uploads` counts a request only once its body has arrived; a body still arriving is bounded by the route's `bodyLimit` alone.
- Static files over 64 KiB are streamed, which needs the default transport (the own server has no streaming yet).
- The API document lists a urlencoded body as JSON.
- `inject` applies no transport limits: no body limit, no timeouts.
- The memory session store is per process and lost on restart; behind several instances give `Session` a shared `SessionStore`.
- Not tested on Windows.

## Roadmap

After 0.1.0:

- Profile the throughput gap to raw `node:http` on a quiet machine and close it where the profile points.
- Close the remaining memory gap under load against raw `node:http`.
- A rate limit store and a session store shared between instances.
- A security review by someone outside the project.

## Security

Please report vulnerabilities privately. See [`SECURITY.md`](SECURITY.md).

## License

[MIT](LICENSE)
