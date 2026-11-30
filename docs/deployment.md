# Deployment

## Docker

`examples/docker/Dockerfile` builds in one stage and runs in another, so the final image holds only the `kovex build` output.

```dockerfile
# Build stage: install dependencies and produce the self-contained bundle with `kovex build`.
FROM node:22.18-alpine AS build
WORKDIR /app
ARG PNPM_VERSION=10.34.6
RUN npm install -g pnpm@${PNPM_VERSION}
# The whole context is copied first so local tarballs (before publishing) are present for the install.
# The install refuses to run without a lockfile: run `pnpm install` once in this directory to create `pnpm-lock.yaml` before `docker build`.
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm exec kovex build server.ts

# Runtime stage: only the build output, no dependencies, no source.
FROM node:22.18-alpine
WORKDIR /app
COPY --from=build /app/dist ./dist
ENV HOST=0.0.0.0 NODE_ENV=production
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/health`).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Exec form: Node is PID 1 and receives SIGTERM directly from `docker stop`.
CMD ["node", "dist/server.mjs"]
```

`examples/docker/.dockerignore` keeps `node_modules`, `dist` and `.git` out of the build context. The Dockerfile installs with `--frozen-lockfile`, so the context needs a `pnpm-lock.yaml`.

The example pins `@kovex/core` and `@kovex/build` to `0.0.0`, which is not on the registry, so `pnpm install` in this folder fails until the release is published. Until then, the packages reach the image as tarballs: the gated test `packages/build/test/docker.e2e.test.ts` packs both packages, points the example at the tarballs, writes the lockfile, builds the image and checks `/health` and `/hello`. Run it with `KOVEX_DOCKER_E2E=1` after `pnpm build` in the repository root. After the release, run `pnpm install` here and `docker build` works from the folder alone.

The `CMD` uses exec form so Node runs as PID 1 and receives SIGTERM itself. A shell-form `CMD` would put `/bin/sh` in front and the signal would never reach the app.

The `HEALTHCHECK` calls `/health`, which the `Health` plugin serves (`app.install(Health)`). It uses Node itself because the alpine image ships no `curl`. Orchestrators that distinguish liveness from readiness should probe `/health` and `/ready` respectively; `/ready` turns 503 as soon as shutdown begins or the event loop is overloaded.

## Metrics scrape access

`Metrics` serves `/metrics` on the application's own listener, and it shows route patterns, the status mix and, with `includeProcess`, memory. Close it one of two ways: `app.install(Metrics, { auth: true })` with `Auth` installed, so the scraper sends a credential; or a network rule that lets only the scraper reach the path (an ingress rule, or a reverse proxy that does not forward it). `RateLimit` counts scrapes, so give the scraper a budget above its scrape rate.

## Binding: the `HOST` rule

Kovex listens on `127.0.0.1` by default so a development server is never exposed to the network by accident. Inside a container that default is unreachable from outside: published ports connect to the container's network interface, not its loopback. Set `HOST=0.0.0.0` (the Dockerfile does) so the port is reachable.

If a Docker or Kubernetes environment is detected (`/.dockerenv` exists, or `KUBERNETES_SERVICE_HOST` is set) and the app listens on loopback, Kovex logs one warning naming the host.

## Memory limits

Node sizes its heap from the host's memory unless told otherwise. Set `--max-old-space-size` (in MiB) from the container limit, leaving headroom for buffers and the runtime: about 75% of the limit, so a 512 MiB container uses `--max-old-space-size=384`.

```dockerfile
CMD ["node", "--max-old-space-size=384", "dist/server.mjs"]
```

## Processes and throughput

Production runs the `kovex build` output, as the Dockerfile above does, not the unbundled app: on 2026-11-26 the built benchmark app used 55.6 to 58.0 MiB of resident memory at idle and the same app unbundled 84.7 to 86.3 MiB (`docs/benchmarks.md`, "Memory"). One Node process serves its requests on one thread. For more throughput, run one process per core, or one process per container with several containers behind a load balancer. Total memory is then multiplied by the number of processes; size each container's limit for one process. The memory session store and the memory rate-limit store are per process (see "Limits").

## Server options

The default transport takes `headersTimeoutMs`, `requestTimeoutMs`, `keepAliveTimeoutMs`, `maxRequestsPerSocket`, `onError` and the limits `maxHeaderBytes`, `maxHeaders`, `maxBodyBytes`. Anything else in `server` is refused at start-up. `maxHeaders` (100 by default) is a positive safe integer, and any other value is refused at start-up; a request with more header fields than that is answered `431` with `Connection: close`, on both transports. The own stack (`import { KovexHttpServer } from '@kovex/core/server'`, then `transport: (handler, bodyLimitFor) => new KovexHttpServer({ handler, bodyLimitFor, … })`) takes the URI and pipelining limits as well.

`route({ bodyLimit })` sets the largest body one route accepts, in bytes, in place of `maxBodyBytes` (1 MiB by default). Both transports look the limit up from the method and path when the request head arrives and declares a body (`Content-Length` or `Transfer-Encoding`); a request without one costs no lookup. A declared length over the limit is answered `413` before any of the body is read, including a request that sends `Expect: 100-continue`, and a chunked body is answered `413` as soon as it crosses the limit. A body is held in memory until the handler runs, so a route can hold up to its `bodyLimit` times the requests it has in flight at once; size the container's memory for that product, and raise the limit only on the routes that need it. Without a `bodyLimit` on any route the lookup is skipped. The own stack takes the function from the factory's second argument, as shown above; leaving it out gives every route the transport's limit. No throughput or memory figure is claimed here: the throughput gate (`pnpm bench --servers kovex,kovex-own`, 5 rounds, run 2026-11-21 at one-minute load averages of 8.4 for the base and 7.7 for the change) found both servers within 5 % of the commit before this change.

## Connection reuse

A keep-alive connection serves any number of requests by default (`maxRequestsPerSocket: 0`). A load balancer that wants to spread load again can recycle connections by setting a limit: after that many requests the reply carries `Connection: close`. Behind a load balancer that already rotates connections, leave the default.

## Limits

- Each connection may buffer up to its route's `bodyLimit` (`maxBodyBytes` where a route sets none), and there is no global cap on the bytes buffered across connections. Put a reverse proxy with connection limits in front.
- The memory session store and the memory rate-limit store are per process: behind several instances each instance counts and remembers on its own, and a restart loses them.

## Logging

`ctx.log` and `app.log` write one line per event at level `info` and above, as readable lines. Set `KOVEX_LOG_FORMAT=json` for one JSON object per line (`level`, `time`, `msg` and the event's fields); colour is on only for a terminal, `FORCE_COLOR` forces it and `NO_COLOR` turns it off. The level is not read from the environment: pass `logger: createLogger({ level: 'warn' })` to `new Kovex`.

A line written through `ctx.log` carries the request's `id`. The access log is one `request` line per reply (`method`, `path`, `status`, `ms`). It is on when `NODE_ENV=development` and off otherwise, because in production the line costs more throughput than it is worth. `KOVEX_LOG_REQUESTS=on` or `off` overrides the `logRequests` option, which overrides that default.

The request id is the incoming `x-request-id` when it is 1 to 64 characters of letters, digits, `.`, `_` and `-`; otherwise a new UUID. Every reply carries it in `x-request-id`, error replies and the 500 that replaces an unsendable reply included, and `ctx.id` holds it.

## Configuration

`defineConfig(schema, env)` reads environment variables through a TypeBox object schema. Values arrive as strings and are converted to the schema's types, schema defaults apply, keys the schema does not name are ignored, and every failing key is reported at once in one `ConfigError` (`failures` is a list of `{ key, reason }`).

```ts
import { defineConfig, ConfigError, t } from '@kovex/core'

const config = defineConfig(
  t.Object({ PORT: t.Integer({ default: 3000 }), DATABASE_URL: t.String(), DEBUG: t.Optional(t.Boolean()) }),
  process.env
)
```

With `DATABASE_URL` unset and `PORT=abc` the error message is `Invalid configuration: PORT must be integer; DATABASE_URL is required`. Catch `ConfigError` at start-up and exit.

## Source maps

`kovex build` writes `server.mjs.map` beside `server.mjs` and links it from the bundle. Node uses it only with `node --enable-source-maps dist/server.mjs`, which makes a stack trace name the TypeScript file and line. The flag costs time when an `Error` is created, so leave it off where stack traces are not read.

The map is written on every build, whether or not `--no-minify` is given: it is a linked file (`sourcemap: 'linked'` in `BUNDLE_OPTIONS`, `packages/build/src/bundle.ts`), and `kovex build` has no flag to turn it off or to inline it. `--out <dir>` decides where both files go.

## Stopping

`docker stop` sends SIGTERM; Kovex closes gracefully, finishes in-flight requests and exits with code 0. `app.close()` stops accepting connections, closes idle ones, and waits for in-flight requests. Connections still open after `closeGraceMs` (10 seconds, `ServerDefaults.closeGraceMs`) are closed by force. The value is the default of the transport's `close(graceMs)` and is not a `server` option, so `app.close()` and the signal handler always use 10 seconds. A second SIGTERM or SIGINT exits at once with code 1. `handleSignals: false` leaves the signals to the application.
