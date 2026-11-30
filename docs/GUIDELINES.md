# Kovex Engineering Guidelines

These rules apply to every package, example and script. Mechanical rules are enforced by guard tests (`packages/*/test`); judgement rules are checked by the review checklist in `docs/REVIEW.md`. Aim: **the code explains itself, so no separate documentation is needed to understand how it works.**

## 1. No magic values

A magic value is any literal number, string or flag whose meaning is not obvious from its place in the code.

- Every such value is a named `const`, an `as const` object or an `enum`, and code refers to it by name.
- Follow the idiom in `packages/core/src/support/` (`HttpStatus`, `HttpHeader`, `HttpMethod`, `LogEvent`, `Duration`).
- Covers: status codes, durations, sizes, header and environment variable names, file and directory names, CLI flags, exit codes, algorithm names, separators, regular expressions, and message text.
- Messages live in a catalogue of template functions per module (`ArtifactMessage.changedSchema(key)`), not inline in `throw new Error(...)`.
- **Reuse before adding.** Search before declaring a type, constant, `as const` object, message or regex. Statuses, headers, methods, media types, error codes, log events, sizes, durations, encodings and characters already exist in `packages/core/src/support/` (`HttpStatus`, `HttpHeader`, `HeaderValue`, `HttpMethod`, `MediaType`, `ContentType`, `ErrorCode`, `LogEvent`, `Bytes`, `Duration`, `Encoding`, `CharCode`). A type that copies another type's fields is derived from it instead (`Pick`, `Omit`, `Partial`, `typeof X[keyof typeof X]`).
- **Group by feature.** Constants live beside the module that owns them. Used by two modules of one feature, they move to that feature's constants module; used across features, to `support/`. Related constants form one `as const` object named for the feature (`FormDefaults`), not loose `const`s.
- **Model, don't scatter.** A closed set of values is an `as const` object with its derived union type (`enum` is unavailable under `erasableSyntaxOnly`). Plain data is a `readonly` interface. Data with invariants or behaviour is a class that checks them in its constructor and keeps state in `#private` fields.
- Allowed literals: `0` and `1` where the meaning is obvious, and anything inside `test/`.
- Guard tests: `no-magic-values`, `no-magic-strings`. They must cover every `src` directory.
- Guard test `no-inline-messages` fails a `throw new Error(...)` whose message is written inline instead of coming from a catalogue.
- Guard test `no-inline-messages` also fails a constant declared with the same name in two modules of one package; declare it once and import it.

## 2. SOLID

| Principle | Rule in this repo |
|---|---|
| Single responsibility | One reason to change per module and per class. A function does one thing at one level of abstraction. |
| Open/closed | Add behaviour by adding an entry to a registry or rule list (`REQUIREMENTS`, `LEAF_STRATEGIES`, `CliCommand[]`, `classify` rules), never by editing an `if` chain. |
| Liskov | Every implementation of an interface passes the same contract test (for example both `PartChecker` implementations). |
| Interface segregation | Consumers receive the smallest interface they use (`ArtifactLookup`, not `ArtifactStore`). |
| Dependency inversion | Inject process, fs, clock, transport, importer and environment. Modules do not call `process.exit`, `Date.now()` or `spawn` directly, except in a single entry file. |

## 3. Design patterns

Use a pattern when it removes branching or coupling that exists today. Name the type after the pattern's role so the structure is visible.

| Situation | Pattern | Example here |
|---|---|---|
| Branching on a kind or type | Strategy plus registry | reply converters, leaf strategies, unknown-key policy |
| Add behaviour without editing a class | Decorator | `FastPathPartChecker` around `GenericPartChecker` |
| A family of commands | Command registry | `CliCommand` (`build`, `dev`) |
| Behaviour depends on lifecycle | State | HTTP parser states, connection lifecycle |
| Optional collaborator | Null Object | `NullTypecheck`, empty `ArtifactStore` |
| React to events | Observer | `Watcher.on(listener)` |
| Choose an implementation at construction | Factory | `createTypecheck`, `createWatcher` |

A pattern with one trivial implementation and no second use is removed (YAGNI).

## 4. Type safety: every value has a proper type

A type states what the value is. Escaping the type system moves the failure to runtime, so we do not do it.

- **No `any` in any form:** `any`, `any[]`, `Record<string, any>`, `Function`, `object`, `{}`, `<any>` casts, and implicit `any`.
- **`unknown` only at a trust boundary** (`JSON.parse`, network input, `process.env`, `catch` clauses, dynamic `import()`, results of external libraries). It is narrowed in the same function, by a type guard or by schema validation (TypeBox `Check`), into a precise type. `unknown` is never stored, returned from an exported function or passed down.
- **No assertions to silence the compiler:** no `as unknown as T`, no `as T` on a value nobody checked, no non-null `!`, no `@ts-ignore`, no `@ts-expect-error` (tests that prove a compile error may use it, with the reason on the line). `as const` and `satisfies` are fine.
- **No hacky access:** no `obj['field']` to bypass visibility, no reading private or undocumented runtime APIs (`process._getActiveHandles`), no `(x as { secret: T }).secret`. If code needs something, expose it through a typed interface.
- **Missing values are modelled, not hidden.** `T | undefined` is handled explicitly. Array and record lookups (`noUncheckedIndexedAccess`) are checked before use. `?.` and `??` are not used to swallow a value that must exist; fail with an error that names it.
- **Model kinds with the type system:** discriminated unions (`kind`), `as const` objects with derived union types instead of bare strings and numbers, `readonly` for data that must not change, branded types where two strings or numbers must not be mixed (route key, file path, port). `switch` over a union is exhaustive and ends in a `never` check.
- **Generics are constrained** (`T extends Shape`), never defaulted to `any`. Exported functions and methods declare their return types.
- **`catch (error: unknown)`** is narrowed with one shared helper (`toError`) before use.
- **Test doubles implement the real interface** (a typed `FakeChild`), not `as any`.
- Guard test (`no-unsafe-types`) scans `src`, `test`, `scripts` and `benchmarks` for the patterns above, with a checked-in allowlist that may only shrink.
- An allowlist has no headroom: an entry whose finding is gone, a value above what is found, and a `maxEntries` above the entry count all fail (`guards/allowlist.test.ts`), so it is tightened as soon as the code improves.

## 5. Readable without documentation

- Names state intent: `reduceBatchToAction`, not `process`. A reader can tell what a function does from its name and signature.
- Functions are about 20 lines or fewer, with one level of abstraction. Extract a well-named function instead of writing a comment above a block.
- No boolean flag parameters. Use two functions or a named options object or an `as const` mode.
- Early returns instead of nested `if`. No `else` after `return`.
- No dead code, unused parameters or commented-out code.
- **Say each thing once.** Two functions with the same body or the same rule, in one file or in two, become one function owned by the module the rule belongs to. Copy-paste with one value changed becomes one function taking that value. Things that look alike but change for different reasons may stay apart.
- **No thin private helpers.** A private one-line helper that only renames or forwards one expression, call or property access, and is used once, is inlined or becomes a named constant. A one-line rule used in several places or naming a domain rule lives with its data: a method on the owning class, or an export of the module that owns the concept. Free functions that all take the same object become a class.
- **OOP.** State and the rules that guard it live together in one class; behaviour that decides from another object's fields moves onto that object. A lifecycle held in several booleans becomes one `phase` over an `as const` union, or a State type. Prefer composition (a Strategy passed in) over a subclass that overrides one step. Keep the public surface minimal.
- Types follow section 4.
- **No comments by default.** A comment above a block means the block should be a well-named function; a comment on a value means it should be a named constant. Allowed: a non-obvious **why** the code cannot express (a protocol rule with its RFC, a workaround with its reason, a security reason), and `/** … */` on a public export, which users read in their editor.
- Error handling is explicit: errors carry the failing path or value and the cause (`new Error(message, { cause })`).
- State is owned by a class or a closure with a clear owner, not by module-level `let`.

## 6. Tests

- Failing test first, and watch it fail for the right reason.
- One behaviour per test, and the name states the behaviour.
- Real code over mocks. Fake only process, network and filesystem boundaries.
- Temporary directories via `mkdtemp` under `os.tmpdir()`, ports via `0`, durations as named constants.
- Every interface with more than one implementation has a shared contract test.
- Fast path versus generic path is checked by a differential test over a growing schema corpus.

## 7. Performance and weight

- Do not optimise without a measurement. Record the number in `docs/benchmarks.md` with the date and commit.
- Hot paths (`Connection`, `Router`, `RequestHandler`, validation) must not regress by more than 5 % throughput.
- No new runtime dependency without a written reason in the pull request and a bundle-size check.
- `@kovex/core` has no build-time dependency (enforced by `architecture.test.ts`).

## 8. Security

Everything from the network is hostile: the request line, headers, cookies, query, body, file names and sizes.

- **Bound everything a client controls:** body, header and part sizes, field, file and header counts, nesting depth, keys held in a store. No unbounded collection or loop over client input.
- **Prototype pollution:** objects built from client keys are null-prototype and refuse `__proto__`, `constructor` and `prototype`; JSON goes through `parseJsonSafely`.
- **Paths:** a client-supplied path is decoded once, refuses `..`, `.`-prefixed segments, backslashes and null bytes, and must stay inside its root after `realpath`.
- **Headers:** response header names and values are validated (no CR or LF); client values are never copied into a header unchecked.
- **Secrets:** compared with `timingSafeEqual`; randomness from `node:crypto`; signing keys have a minimum length and can rotate; secrets never reach logs, error bodies or the API document.
- **Cookies and sessions:** `HttpOnly`, `Secure` outside development and `SameSite` by default; a new session id on login; CSRF checks on unsafe methods.
- **Errors and logs:** submitted values are never echoed; stacks and causes only in development; logs carry ids and paths, not request data.
- **Regular expressions** on client input cannot backtrack catastrophically.
- **Fail closed:** when a check cannot decide, the request is refused.
- **Resources:** timers, streams and sockets are released on every exit path.
- Each rule a change touches has a test that sends the hostile input.

## 9. Repo rules

- Node >= 22.18, ESM only, TypeScript with `erasableSyntaxOnly`, `.ts` relative imports.
- Public exports are a strict list (`test/exports.test.ts`). Adding an export needs an owner decision.
- The CLI and the dev child run with Node's native type stripping (no tsx). Node does not strip TypeScript under `node_modules`, so a published `@kovex/core` must ship JavaScript; project files are transpiled by the dev loader.
- Commits are small and conventional (`refactor(core): ...`). No attribution trailers.
- Scratch and debug files are not committed. A file in the repo root or `scripts/` is referenced by a script, a test or a document; the `scripts-referenced` guard fails a file under `scripts/` that nothing uses.
- Tests and scripts read tracked inputs only: the `tracked-inputs` guard fails a test or script that names a git-ignored directory, so the suite passes on a clean checkout.
