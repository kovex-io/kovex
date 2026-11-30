---
name: kovex-add-plugin
description: Use when adding a plugin or a new entry point (`@kovex/core/<name>`) to Kovex, when a plugin needs code that lives in another plugin, or when a plugin starts answering with a new status, error code or log event.
---

# Adding a Kovex plugin

## Overview

A plugin is one folder, one import path and one row in each catalogue it touches. Guard tests fail on most missed wiring, but only after a full run, and some steps (docs sections, the changelog, where shared code goes) no test checks. This page lists every place a new plugin reaches, so you can plan the change set before writing it.

**Core principle:** a plugin costs nothing to an app that does not import it, and it never reaches into another plugin.

## Where a plugin reaches

`<name>` is the folder and import name in kebab case (`ip-filter`); `<Name>` is the plugin constant (`IpFilter`).

| Place | Change | Checked by |
|---|---|---|
| `packages/core/src/plugins/<name>/<name>.ts` | the plugin, its config, its local constants and its message catalogue | review |
| `packages/core/src/plugins/<name>/index.ts` | named re-exports only: values, then `export type` | `exports.test.ts` |
| `packages/core/package.json` `exports` | `"./<name>"` with `source`, `types`, `import`, mirroring `./src/plugins/<name>/index.ts` under `./dist/` | `entry-points.test.ts` |
| `packages/core/package.json` `publishConfig.exports` | the same entry without the `@kovex/source` condition (same rule) | `pack-contents.test.ts` |
| `tsconfig.json` `paths` | `"@kovex/core/<name>": ["./packages/core/src/plugins/<name>/index.ts"]` | `entry-points.test.ts` |
| `packages/core/test/exports.test.ts` `EXPECTED` | `'./<name>': [<sorted value exports>]`. The owner asking for the plugin counts as the decision for its own names, nothing more | `exports.test.ts` |
| `packages/core/test/<name>.test.ts` | behaviour through `inject` from `../src/testing/index.ts`, one behaviour per test | `pnpm test` |
| `docs/plugins.md` | a row in the phase table, a `## <Name>` section (import, type-checked example, key/default/meaning table, phase, limits) | `docs-imports.test.ts` checks the example's imports |
| `docs/plugins.md` "Errors a plugin answers with" | a row for every status the plugin answers with | review |
| `docs/plugins.md` "Order and combination" | only if install order matters against another plugin in the same phase | review |
| `README.md` Plugins list, `AGENTS.md` "Where the project stands" | add the plugin by name | review |
| `CHANGELOG.md` `## Unreleased` | one line for users (see Release note below) | review |

Not touched by a new plugin: the basic example, `packages/build`, the guard allowlists (they only shrink), the bundle ceiling.

## Decisions keyed to what the plugin does

| If the plugin… | Then |
|---|---|
| extends what an existing plugin already owns (a flash message stored in the session) | add it to that plugin's folder and entry point instead of a new plugin: no new import path, no plugin-to-plugin import, no install-order rule |
| answers with an error status | `app.declareError({ status, appliesTo? })` in `install`, and answer with `ctx.fail(new HttpError(status, Message.X, { code: ErrorCode.Y }))`. Without the declaration, a route with a contract under the default `responses: 'enforce'` turns the reply into a 500 |
| needs an error code | without `code` the reply carries the status's own (`SERVICE_UNAVAILABLE` for 503); reuse an `ErrorCode` entry only when the meaning is the same (`OVERLOADED` is Health shedding load, not any 503); a new meaning is a new entry in `support/errors/error-code.ts` |
| logs | add the event to `LogEvent` (`support/logging/log-event.ts`) and to the pinned map in `test/log-event.test.ts`; log route patterns and ids, never the raw path, query, header or address |
| reads the clock or measures time | `app.runtime.now()` / `app.runtime.monotonic()`, never `Date.now` or `performance.now` |
| reads the file system | an injected port, as `plugins/static/file-system.ts` does |
| needs code another plugin has privately | move that code to the lowest layer both may import (`support/` for pure rules, `context/` for request-reading rules) and import it from both. Copying it fails "say each thing once" and the duplicate-constant guard |
| must import another plugin's public module | an entry in `ALLOWED_PLUGIN_IMPORTS` in `test/architecture.test.ts`. That is an owner decision; ask first |
| provides something routes declare a need for | `app.provide(Capability.X)`; a new `Capability` value is an owner decision |
| reuses a name that already means something (`RequestTimeout` vs `HttpStatus.RequestTimeout` and `requestTimeoutMs`) | raise the collision with the owner before writing code; keep their name if they keep it, and separate the two in the docs |
| has a cost someone will ask about | measure it: a server in `benchmarks/servers/kovex-<name>.mjs`, listed in `PLUGIN_SERVERS` in `benchmarks/run.mjs`, results recorded in `docs/benchmarks.md` "Plugin costs" with date, machine and spread. Otherwise the table says `not measured` and no cost is claimed |

## The plugin module

Shape every plugin follows (from `cookies-plugin.ts` and `rate-limit.ts`):

```ts
import type { Plugin } from '../../app/plugin.ts'
import { Phase } from '../../app/request/pipeline.ts'
import { HttpError } from '../../support/errors/errors.ts'
import { HttpStatus } from '../../support/http/status.ts'

export interface MaintenanceConfig {
  /** Paths that stay open while the rest answers 503. */
  readonly open?: readonly string[]
}

const PLUGIN_NAME = 'maintenance'
const MaintenanceMessage = {
  closed: 'Closed for maintenance',
  invalidOpen: 'Maintenance: open must be an array of paths'
} as const

function assertValidConfig(config: MaintenanceConfig | void): void {
  if (config?.open !== undefined && !Array.isArray(config.open)) throw new TypeError(MaintenanceMessage.invalidOpen)
}

export const Maintenance: Plugin<MaintenanceConfig | void> = {
  name: PLUGIN_NAME,
  install(app, config) {
    assertValidConfig(config)
    const open = new Set(config?.open ?? [])
    app.declareError({ status: HttpStatus.ServiceUnavailable, appliesTo: (route) => !open.has(route.pattern) })
    app.intercept(Phase.Setup, async (ctx, next) =>
      ctx.route !== undefined && open.has(ctx.route.pattern)
        ? next()
        : ctx.fail(new HttpError(HttpStatus.ServiceUnavailable, MaintenanceMessage.closed)))
  }
}
```

- Config is checked once at `install`, so a bad value fails at start, not on the first request. Error messages name the plugin and the key, and come from the catalogue.
- Work that does not depend on the request (sets, regexes, signers) is built in `install`, not per request.
- Per-request state goes in `ctx.state` under a module constant key, read back through an exported `<thing>Of(ctx)` that throws a named error when the plugin is not installed (`cookiesOf`).
- Phases run `setup`, `monitoring`, `security`, `negotiation`, `validation`, `call`, `fallback`. Pick the earliest phase that has what the plugin needs: refusing clients is `security`, reading request headers for everyone is `setup`, wrapping the handler is `call`, rewriting the reply is `fallback`.

## Release note

- While `.changeset/first-release.md` exists, the first release is pending: add one line under `## Unreleased` in `CHANGELOG.md` and no changeset.
- Once it is gone, run `pnpm changeset`. A new plugin is a `patch` while Kovex is `0.x`; only a breaking change is `minor`.

## Before committing

1. Run the new test file alone and watch it fail first: `node --import tsx --conditions=@kovex/source --test --test-timeout=60000 packages/core/test/<name>.test.ts`.
2. If code moved out of another plugin, run that plugin's test file green before writing the new plugin.
3. `pnpm build` (the new entry must exist in `dist/`), then `pnpm typecheck && pnpm test`.
4. `pnpm check:pack` and `node scripts/release/smoke-install.ts`: the new path is in the tarball and resolves after install.
5. Review with `.claude/skills/kovex-code-review/SKILL.md`, including the security pass for anything the client sends.
6. One commit for a moved helper (`refactor(core): …`), one for the plugin (`feat(core): …`). Stage by path: another session may have work in the same tree. No attribution trailers.

## Common mistakes

| Mistake | Effect |
|---|---|
| Status answered without `declareError` | 500 `RESPONSE_CONTRACT_VIOLATED` on every route with a contract |
| Helper copied from another plugin | duplicate-constant guard fails; two rules drift apart |
| `import … from '../rate-limit/…'` | `architecture.test.ts` fails |
| Entry in `package.json` but not `tsconfig.json` | `entry-points.test.ts` fails, and `@kovex/core/<name>` does not resolve in the type check |
| `pnpm test` without `pnpm build` after adding the entry | tests that read `dist/` fail for a reason unrelated to the change |
| Client address, path or header value in a log or error body | security finding; log the route pattern and the request id |
| A cost claimed without a benchmark in `docs/benchmarks.md` | review finding; write `not measured` |
