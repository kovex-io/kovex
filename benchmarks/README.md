# Benchmarks

Reproducible HTTP throughput for Kovex and the servers it is compared with. Every number in `docs/benchmarks.md` that
compares Kovex with another server must come from a run of this harness, with the result file kept in `results/`.

## Run

```sh
pnpm build                       # Kovex loads from packages/core/dist
pnpm bench --out results/<date>.json
```

A relative `--out` is relative to `benchmarks/`, because the script runs there.

Options: `--seconds` (default 10), `--connections` (32), `--rounds` (3), `--servers kovex,raw,fastify,express`.

A server may answer different routes from the shared two, and may print request headers for the load generator to send on its `listening` line (`scripts/lib/bench-routes.ts`). The cost of the plugins is a run of its own:

```sh
pnpm bench --servers kovex,kovex-session,kovex-static --rounds 5 --out results/<date>-plugins.json
```

The cost of the response contract is a run of its own:

```sh
pnpm bench --servers kovex-off,kovex-strip,kovex-enforce --rounds 5 --out results/<date>-responses.json
```

What one request costs is a run of its own: `pnpm bench:cost [--rounds 3] [--seconds 8]` starts `raw`, `fastify`, `kovex` and `kovex-built` (`kovex` bundled by `kovex build`) with the preload `scripts/lib/cost-probe.mjs`, and reports per route the requests per second, the CPU microseconds per request, the promises and `Error`s created and the header bytes written per reply, then the idle resident and heap memory of each server and the time Kovex's handler takes with no socket. Counting slows a server, so CPU and counts come from separate runs. The result is written to `results/<date>-cost.json` with the commit, load and CPU count.

## Checking a change against a baseline

```sh
git checkout <commit before the change> && pnpm build
pnpm bench --rounds 5 --out results/baseline.json
git checkout <commit with the change> && pnpm build
pnpm bench --rounds 5 --out results/candidate.json   # same options
pnpm bench:compare benchmarks/results/baseline.json benchmarks/results/candidate.json
```

A change under `packages/core/src/http` is not seen by the default servers, which use the Node transport. Check it with `--servers kovex-own` on both runs. A baseline commit from before the harness had `kovex-own` needs `benchmarks/run.mjs` and `benchmarks/servers/kovex-own.mjs` copied into its checkout first.

Each key gets `within`, `regressed` (median more than 5 percent lower), `inconclusive` or `not-comparable`. The exit code
is 0 for `within`, 1 for `regressed`, 2 otherwise. `inconclusive` means the spread of a key is above 5 percent: close other
programs and repeat with more rounds. Reports taken with different options, Node major versions or platforms are
`not-comparable`. A report also records the commit, whether the tree was dirty, the CPU count and the load average.

## Method

- Load generator: autocannon, the same machine as the servers, pipelining 1.
- Routes: `GET /users/42` returns `{ id }`; `POST /users` parses a small JSON body and returns it with status 201.
- Every server runs in `NODE_ENV=production` with JSON logs and no request logging.
- Servers alternate across rounds: the start position rotates, so no server always runs first or last.
- Only 2xx replies count. A run with any other reply is refused and exits with code 2, because the load generator
  counts error replies as requests.
- The table reports the median of the rounds and the spread, `(max - min) / median`.

## Servers

| Name | What it is |
|---|---|
| `kovex` | `@kovex/core` with `ContentNegotiation`, the default configuration |
| `raw` | Node's `http` module with no framework |
| `fastify` | Fastify 5.12.8 |
| `express` | Express 5.3.0 |
| `kovex-own` | `kovex` on its own HTTP server (`KovexHttpServer`). Not in the default run; name it with `--servers` |
| `kovex-session` | `kovex` with `Session` installed, sent the cookie of a session the server created at start, so each request is one store read. Measured on `GET /users/:id` only. Not in the default run; name it with `--servers` |
| `kovex-static` | `kovex` with `Static` serving `examples/web/public`. Measured on `GET /assets/app-3f9a1c2b.js` only. Not in the default run; name it with `--servers` |
| `kovex-off`, `kovex-strip`, `kovex-enforce` | `kovex` with a declared response on both routes, one per `responses` mode. Not in the default run; name them with `--servers` |

NestJS and Elysia are not in the harness yet. Claims about them are not allowed until they are.

## Reading the results

- Compare rows within one run, not across runs; the machine's load changes between runs. Record the load average the
  runner prints beside each figure.
- A spread above 5 percent means the run was noisy. Rerun it with more rounds before quoting it.
- The harness measures throughput only. Memory and cold start are measured by the scripts in `scripts/`.
