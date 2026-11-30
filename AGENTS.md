# AGENTS.md

Instructions for AI coding agents and for humans who want the short version. For the long version read `README.md`, `docs/NORTHSTAR.md` and `docs/GUIDELINES.md`.

## What this repository is

Kovex is a backend framework for Node, written in TypeScript. It is a pnpm monorepo:

| Path | Package | Purpose |
|---|---|---|
| `packages/core` | `@kovex/core` | `Kovex` application, routing, request pipeline, plugins, `node:http` transport (default) and an opt-in own HTTP/1.1 server |
| `packages/build` | `@kovex/build` | `kovex` CLI, `build`, the `dev` supervisor, and the validator generator |
| `examples/` | n/a | runnable example apps |
| `docs/` | n/a | north star, guidelines, architecture, plugins, deployment, benchmarks, review checklist |
| `scripts/` | n/a | benchmark and maintenance scripts |

Status: pre-alpha, unpublished. Node >= 22.18, ESM only, `.ts` relative imports, `erasableSyntaxOnly`.

## The north star

Three pillars, in this order of tie-break only when they conflict: **better developer experience, fastest, lightweight.** Kovex is also meant to suit microservices and to be secure by default. Details and the "will not do" list are in `docs/NORTHSTAR.md`. Every change must serve one pillar and keep the others from regressing (benchmarks within 5 percent).

## Commands

```sh
pnpm install
pnpm build                         # once after cloning: the tests and the type check read the built packages
pnpm typecheck && pnpm test      # run both before finishing or committing
pnpm kovex dev <entry>           # developer loop
pnpm kovex build <entry> --out <dir>
```

Run a single test file: `node --import tsx --conditions=@kovex/source --test --test-timeout=60000 <file>`.

## Before you add code: search first

Before declaring any type, constant, `as const` object, message, regex or helper, look for one that already exists. Reusing it is the rule; a second name for the same thing is a review finding.

1. Search the value and likely names: `grep -rn "<value or name>" packages/*/src`.
2. Check the shared catalogues in `packages/core/src/support/`:

| Need | Reuse |
|---|---|
| status code | `HttpStatus` (`http/status.ts`) |
| header name / protocol token | `HttpHeader`, `HeaderValue` (`http/http-header.ts`) |
| method | `HttpMethod` |
| media type / content type | `MediaType`, `ContentType` (`http/media-type.ts`) |
| error code in a reply | `ErrorCode` (`errors/error-code.ts`) |
| log event / log field | `LogEvent`, `LogField` |
| size / duration | `Bytes`, `Duration`, `seconds()` (`text/units.ts`) |
| text encoding / character | `Encoding`, `CharCode` |
| error from `catch` | `toError`; an HTTP error is `HttpError` |
| JSON from a client | `parseJsonSafely` |

3. Derive a type from an existing one (`Pick`, `Omit`, `Partial`, `typeof X[keyof typeof X]`) rather than copying its fields.
4. Search for a function that already does the same work. If one exists in another module, move it to the module that owns the rule and import it from both places.

## Code standard (the rules are in `docs/GUIDELINES.md`; this is the checklist)

- **No magic values.** Every literal in logic is a named constant; every thrown message comes from a `…Message` catalogue. A closed set is an `as const` object plus its derived union type; TypeScript `enum` is not allowed (`erasableSyntaxOnly`). Related constants are grouped in one object per feature (`FormDefaults`).
- **Group by feature.** A constant used by one module stays in it; by several modules of one feature, in that feature's constants module; across features, in `support/`. Declare it once.
- **Say each thing once.** Two functions with the same body or rule become one. Copy-paste with one value changed becomes one function taking that value.
- **No thin private helpers.** Do not write a private one-line function that only renames or forwards one expression and is used once: inline it or name the value. A reused one-line rule lives with its data, as a method on the owning class or an export of the owning module.
- **Model with types and classes.** Plain data is a `readonly` interface. Data with invariants or behaviour is a class that checks them in the constructor and keeps state in `#private` fields. A lifecycle in several booleans becomes one `phase` field or a State type.
- **SOLID and patterns where they remove branching.** A new kind of behaviour is a registry entry or a Strategy implementation, not a new `if` branch. Inject `process`, `fs`, clock, randomness and environment. No module-level `let`. No abstraction with a single trivial implementation.
- **Types.** No `any`, no unchecked `unknown`, no `as unknown as`, no non-null `!`, no `@ts-ignore`. Exported functions declare return types.
- **Self-documenting, no comments.** Names say intent. Do not write a comment to explain code; rename or extract instead. Allowed: a non-obvious *why* (a protocol rule, a workaround, a security reason) and `/** … */` on a public export.
- **Small functions.** About 20 lines or fewer. Guard tests enforce a length limit with a checked-in allowlist that may only shrink.
- **Secure by default.** Bound everything a client controls; null-prototype objects for client keys; paths stay inside their root; secrets compared with `timingSafeEqual` and generated with `node:crypto`; client values never echoed in errors or logs; fail closed. The full list is `docs/GUIDELINES.md` section 8.
- **Tests first.** A failing test for the right reason, then the code. One behaviour per test. Real code over mocks. A test for each security rule a change touches.
- **Measure before optimising.** Record numbers in `docs/benchmarks.md` with date and machine. Do not claim "faster than X" without a benchmark against X in the repo.
- **Public exports are a strict list** (`packages/core/test/exports.test.ts`). Adding an export is an owner decision.
- **No new runtime dependency** without a written reason and a bundle-size check.

Adding a plugin or an entry point: every place it reaches, and the decisions that belong to the owner, are listed in `.claude/skills/kovex-add-plugin/SKILL.md`.

Before you finish, walk `docs/REVIEW.md` on your own diff and fix what it finds.

## Commits and pull requests

- Small, conventional commits: `feat(core): ...`, `fix(build): ...`, `refactor(core): ...`, `docs: ...`, `test: ...`.
- **No attribution trailers** (no `Co-Authored-By` lines) in commits.
- Do not push, merge, or rewrite history unless asked.
- Scratch and debug files are not committed. Every file in the repository root or `scripts/` is referenced by a script, a test or a document.
- Local agent configuration and planning directories are listed in `.gitignore` and must never be committed. The exceptions are `CLAUDE.md` and `.claude/skills/`, which are shared project instructions and are tracked.

## Measuring performance

- One change at a time, alternating before and after runs.
- Use a clean build. A TypeScript loader (`tsx`) adds about 30 MB of memory and invalidates memory numbers.
- Read the heap and resident set after the load settles. Heap snapshots at two request counts show whether memory is retained.
- Record the machine, the date and the spread.

## Where the project stands

Done: `node:http` transport as the default, build-time validators with a differential-tested fast path, the developer loop, OpenAPI and Swagger UI, problem+json errors, graceful shutdown, one entry point per plugin (`@kovex/core/<name>`), `inject` for tests, per-route `bodyLimit`, the response contract and error mapping, the release pipeline, and the plugins in `docs/plugins.md` (Health, SecurityHeaders, Cors, RateLimit, Metrics, Auth, Compression, Docs, Cookies, Forms and Uploads, Session with CSRF, Static).

Unfinished, in rough priority order:

1. **Memory under load.** On 2026-11-26 (`pnpm bench:memory`, two runs, `45bd6ef` with the `bench:memory` change of `c698f66`, one-minute load 3.3 to 4.2) the `kovex build` output was 55.6 to 58.0 MiB at idle against raw `node:http`'s 51.7 to 52.0 MiB: 3.6 to 6.3 MiB above. The unbundled app (`kovex dev`, `node app.ts`) was 84.7 to 86.3 MiB, mostly because it loads 682 `typebox` files one by one (an earlier scratch measurement at `dc7ef1c`, not re-run, load and spread not recorded). Production runs the build output. Loaded resident memory varied by up to 12 MiB between two runs of one server, so growth under load is not compared yet. `pnpm bench:memory` measures the built app, the unbundled app and raw `node:http` at idle and after 10 seconds of load, then the install size.
2. **The throughput gap.** On 2026-11-26 (`pnpm bench:cost`, three rounds, commit `45bd6ef`, spreads at or under 2.3 percent, one-minute load 1.9 to 4.1 in the tool's per-run lines and 3.45 at the end in the result file) the built Kovex served 64.3k GET and 55.5k POST requests per second against raw `node:http`'s 76.9k and 65.4k. It spent 15.36 against 12.92 µs of CPU per GET and 17.86 against 15.28 µs per POST. Of the unbundled app's 2.11 µs gap on GET, the app layer is 0.69 µs and the transport adapter with the extra reply header bytes is 1.42 µs. The only component at 10 percent or more of request time is Node's `writev` system call, about half of request time in every server. Kovex's own code is about 12 percent in total, with no single file at 10 percent. Not yet explained: why Kovex's `writev` takes 0.7 to 1.4 µs longer than raw's in profiles, and why the built app costs 0.33 µs more per GET than the unbundled one. The POST app layer is not measured. The changes tried and their measured effects are in `docs/benchmarks.md`.
3. **Security and operations.** A security review, GC pause measurements, a rate limit store shared between instances, and individual benchmarks for the plugins other than Compression.
4. **Decisions pending.** The request-id format (UUID today, a counter-based id is cheaper), and whether to keep the opt-in own HTTP server.
5. **Deferred from the review fixes.**
   - The Windows `tsc` spawn (B15).
   - `tsconfig` parity between `kovex build` and `kovex dev` (B16).
   - The unreported parser error (B5).
   - Two public API decisions for the owner: G11 and G12 of the review spec.
   - The `@types/node` bump, which needs the package registry and was not done.
