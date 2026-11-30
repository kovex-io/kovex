# Todo app

A small, complete web application on Kovex: a JSON API for a todo list, stored with Prisma in SQLite, and a React single page that Kovex serves as static files. It runs locally with pnpm and in Docker from the `kovex build` output.

| Part | What it uses |
|---|---|
| API | `@kovex/core` routes with `t` schemas for every request body and a `response` schema per route; `ContentNegotiation` and `Validation` (400 on an invalid request) |
| Database | Prisma 7 (`prisma-client-js` generator) with the `better-sqlite3` driver adapter; one `Todo` model; migrations in `prisma/migrations` |
| Page | React 19, bundled by esbuild into `public/` (`index.html`, `app.js`, `styles.css`); no CDN |
| Plugins | `Health`, `SecurityHeaders` (with a same-origin content security policy), `RateLimit` on writes, `ContentNegotiation`, `Validation`, `Static` with the single-page fallback |

The app lives in `src/`: `app.ts` builds it, `server.ts` is the entry `kovex build` and `kovex dev` start, `database.ts` is the only module that creates the Prisma client, `todo-store.ts` holds the queries, `todo-routes.ts` the schemas and routes, and `todo-contract.ts` the paths, limits and types the page shares with the server. The page is in `web/`.

## Run locally

Node 22.18 or later and pnpm 10. From this folder, with the repository's packages built once (`pnpm install && pnpm build` in the repository root):

```sh
pnpm vendor          # packs @kovex/core and @kovex/build from this repository into vendor/
pnpm install         # installs the two tarballs in place of the 0.0.0 pins and writes pnpm-lock.yaml
pnpm generate        # generates the Prisma client
pnpm migrate         # creates data/todos.db and applies the migrations
pnpm build           # bundles the page into public/ and the server into dist/
PORT=3000 node dist/server.mjs
```

Open http://127.0.0.1:3000/. For the developer loop, `pnpm dev` bundles the page, applies the migrations and runs `kovex dev src/server.ts`, which restarts the server when a file in `src/` changes (run `pnpm build:web` again after changing `web/`).

`package.json` pins `@kovex/core` and `@kovex/build` to the repository's version, as every example does, so a release moves the pins. Until the packages are published, the overrides in `pnpm-workspace.yaml` install `vendor/kovex-core.tgz` and `vendor/kovex-build.tgz` instead; delete them once the version is on the registry. After a change to `packages/core` or `packages/build`, run `pnpm build` in the repository root, then `pnpm vendor` and `pnpm install --force` here: the version stays `0.0.0`, so pnpm would otherwise keep the copy it already has.

## Run in Docker

The image is built from this folder after `pnpm vendor` and `pnpm install`, because the build installs from the tarballs and the lockfile:

```sh
pnpm vendor && pnpm install
docker build -t kovex-todo-app .
docker volume create kovex-todo-data
docker run -d --name kovex-todo -p 3000:3000 -v kovex-todo-data:/app/data kovex-todo-app
docker inspect --format '{{.State.Health.Status}}' kovex-todo    # starting, then healthy
curl -s localhost:3000/api/todos
docker stop kovex-todo && docker rm kovex-todo                   # the todos stay in the volume
```

The image has three stages: the build stage installs everything, generates the Prisma client and runs `pnpm build`; a second stage installs the production dependencies only; the last stage, on `node:22.18-alpine`, holds those dependencies, `dist/`, `public/` and the Prisma schema and migrations. It runs as the `node` user, keeps the SQLite file on the `/app/data` volume, checks `GET /health` every 10 seconds, and at start applies pending migrations with `prisma migrate deploy` before it starts the server with `exec`, so Node is PID 1 and `docker stop` shuts it down gracefully.

## Endpoints

| Method and path | Answer |
|---|---|
| `GET /api/todos` | 200 `{ "todos": [{ "id", "title", "done", "createdAt" }] }`, oldest first |
| `POST /api/todos` | body `{ "title" }`, 1 to 200 characters with at least one that is not white space; 201 with the todo |
| `PATCH /api/todos/:id` | body with `title`, `done` or both; 200 with the todo |
| `DELETE /api/todos/:id` | 204 |
| `GET /health` | 200 `{ "status": "ok" }` while the process runs |
| `GET /ready` | 200 when the database answers a query, else 503 |
| `GET /`, `/app.js`, `/styles.css` | the page; any other page a browser asks for outside `/api` gets `index.html` |

Errors are problem+json documents with a `code`: an unknown id is 404 `TODO_NOT_FOUND`, an invalid body or id is 400 `VALIDATION_FAILED` with the failures under `details`, an unknown body field is refused, and a write over the limit is 429 `RATE_LIMITED` with `Retry-After`.

```sh
curl -s -X POST localhost:3000/api/todos -H 'content-type: application/json' -d '{"title":"Buy milk"}'
curl -s -X PATCH localhost:3000/api/todos/1 -H 'content-type: application/json' -d '{"done":true}'
curl -s -X DELETE localhost:3000/api/todos/1 -w '%{http_code}\n'
```

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `3000` | The port the server listens on; read by the server file `kovex build` generates |
| `HOST` | all interfaces in the image (`0.0.0.0`), Kovex's default otherwise | The address the server binds |
| `DATABASE_URL` | `file:./data/todos.db` (relative to the folder the process starts in); `file:/app/data/todos.db` in the image | The SQLite file, as a `file:` URL; read by the app and by `prisma migrate deploy` (`prisma.config.ts`) |

## Tests

```sh
pnpm test        # node:test; each run migrates a fresh SQLite file in a temporary folder
pnpm typecheck
```

`test/todos.test.ts` drives the app with `inject` from `@kovex/core/testing`: create, list, toggle, edit, delete, 404 for an unknown id, 400 for an empty, blank or too long title, an invalid id and an empty change, the health and readiness routes, the security headers, the single-page fallback, and the write limit.

## Limitations

- **Writes are limited, reads are not, by a workaround.** `RateLimit` applies to every route and has no per-route option. The app gives it a key function and a store (`src/write-rate-limit.ts`): reads share one key the store never counts, and writes are counted per client address, 30 per minute. The workaround keys writes on the whole address, so the plugin's IPv6 prefix grouping does not apply, and reads still carry `RateLimit-*` headers that show a full budget. The counters live in the process, so several instances need a shared store.
- **The Prisma CLI is in the runtime image.** Migrations run at container start with `prisma migrate deploy`, and the CLI brings about 300 MB of dependencies (Prisma Studio and the TypeScript compiler among them). The image is about 450 MB; the server bundle is 4.8 MB because it embeds Prisma's query compiler. Running the migrations from a separate job would leave only better-sqlite3 in the image.
- **The native SQLite addon is loaded from node_modules.** `kovex build` bundles every import and has no way to leave a package out, so better-sqlite3 is bundled, and its own lookup of its native addon fails from the bundle. `src/database.ts` resolves the addon itself and passes it as `nativeBinding`, which is why the image keeps `better-sqlite3` in `node_modules`.
- **The older Prisma generator.** The newer `prisma-client` generator writes TypeScript into the source tree. Node does not strip types inside `node_modules`, and the repository's type guard scans `examples/` and refuses the generated code (`@ts-nocheck`, `any`), so the app uses `prisma-client-js`, which writes JavaScript under `node_modules`.
- **The packages come from tarballs, and the lockfile is not committed.** `@kovex/core` and `@kovex/build` are not published yet, so `pnpm vendor` packs them and `pnpm-workspace.yaml` overrides the pins. The lockfile records the tarballs' hashes, which change whenever the packages change, so each checkout writes its own with `pnpm install`, as `examples/docker` expects.
- **`public/` and `dist/` are build output in `examples/`.** The repository's `no-process-exit` guard scans every file under `examples/`, ignored ones included, and the server file `kovex build` generates calls `process.exit` for an invalid `PORT`. After `pnpm build` in this folder, the guard fails until `dist/` is removed.
- **No favicon.** The browser's request for `/favicon.ico` answers 404.
- **One process, one SQLite file.** SQLite on a local volume suits one instance; several instances need a database server.
