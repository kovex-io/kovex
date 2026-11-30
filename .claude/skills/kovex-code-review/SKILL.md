---
name: kovex-code-review
description: Use when reviewing, finishing or about to commit code in the Kovex repo, or when asked to check code quality, security, SOLID, OOP, design patterns, duplicated code, reuse of existing types and constants, magic numbers or strings, one-line helpers, comments, function size, or whether code is readable without documentation.
---

# Kovex Code Review

## Overview

Review code against `docs/GUIDELINES.md` and the pillars in `docs/NORTHSTAR.md`. Guard tests catch the mechanical rules; this review catches what tests cannot: a type or constant written again instead of reused, duplicated logic, thin helpers, missing patterns, SOLID and OOP breaks, unclear names, security holes and hidden coupling.

The standard: **code that a new maintainer understands from names and types alone, that says each thing once, and that is safe with hostile input.**

**Violating the letter of a rule is violating its spirit.** A literal hidden in a template string, a second copy of a helper "because it is small", a one-off `if` chain on a kind, or a comment that explains unclear code are all findings.

## Procedure

1. Run `pnpm typecheck && pnpm test`. A red tree is a Critical finding; stop and report it.
2. Read `docs/GUIDELINES.md` once. Read the diff or the named files completely before judging.
3. **Search before judging anything new.** For every new type, interface, constant, `as const` object, message, regex or helper in the diff, search the package for an existing one with the same meaning (`grep -rn` on the value and on likely names; start with `packages/core/src/support/`). Also search for a function body that does the same work under another name.
4. Walk the checklist below for every changed function, class and module.
5. Walk the security checklist for every change that touches request input, files, crypto, cookies, sessions, logging or errors.
6. Confirm each suspected defect in the code, and with a failing test when behaviour is involved, before reporting it as Critical.
7. Report in the format at the end. Fix only what the request asks you to fix.

## Checklist

**Reuse before adding.** A new name for something that already exists is a finding.
- Statuses, headers, methods, media types, error codes, log events, sizes, durations, encodings and characters already exist: `HttpStatus`, `HttpHeader`, `HeaderValue`, `HttpMethod`, `MediaType`, `ContentType`, `ErrorCode`, `LogEvent`, `LogField`, `Bytes`, `Duration`, `Encoding`, `CharCode`, `Environment`, `Signal` (all in `packages/core/src/support/`). A literal or a new constant for one of these is a finding, even when its value is right.
- Types: reuse the existing shape (`Ctx`, `Reply`, `RouteSpec`, `RouteMeta`, `Principal`, `ResponseHeaders`, `Runtime`, `Logger`…) or derive from it with `Pick`, `Omit`, `Partial`, `Parameters`, `ReturnType`, `typeof X[keyof typeof X]`. A hand-written type that copies another type's fields is a finding.
- Error handling: `toError`, `HttpError`, `reportTo`, the message catalogues. A new error helper that repeats one of these is a finding.

**Duplication.** Each piece of knowledge has one home.
- Two functions with the same body or the same rule (even with different names or in different files) are merged into one, owned by the module the rule belongs to.
- A constant, regex or message used by two modules of one feature lives in that feature's constants module; used across features, it lives in `support/`. Declared twice is a finding (the `no-inline-messages` guard catches same-name duplicates; this review catches same-value duplicates under different names).
- Copy-paste with one value changed becomes one function or class taking that value as a parameter.
- Not duplication: two things that look alike today but change for different reasons. Name the reason in the finding when you decide to leave them apart.

**Helpers.** A private helper earns its place.
- A private one-line helper that only renames or forwards a single expression, call or property access, and is used once, is a finding. Inline it, or turn the expression into a well-named constant or a method on the type that owns the data.
- A one-line rule that is used in several places or names a domain rule belongs with its data: a method on the owning class, or an exported function in the module that owns the concept. It is not copied into each caller as a private arrow function.
- A file full of free functions that all take the same object is a class waiting to be written.

**Modelling: no magic values.** Any literal number, string, regex, flag, path, exit code, environment name or message in logic is a named constant or a catalogue entry. Check template strings and `throw new Error(...)` too.
- A closed set of values is an `as const` object plus its derived union type (`export const Phase = {…} as const; export type Phase = (typeof Phase)[keyof typeof Phase]`). TypeScript `enum` is not available (`erasableSyntaxOnly`).
- Related constants are grouped in one `as const` object named for the feature (`FormDefaults`, `CookieDefaults`), not scattered as loose `const`s.
- Plain data is a `readonly` interface (a data class without behaviour). Data with invariants or behaviour is a `class` that checks the invariants in its constructor and keeps its state in `#private` fields.
- Messages are template functions in a `…Message` catalogue per module.

**SOLID.**
- One reason to change per module and per class. A function that mixes levels (parsing, policy, IO) is a finding.
- A new kind of thing is added by a registry entry or a new Strategy implementation, never by editing an `if` or `switch` chain (OCP).
- Every implementation of an interface honours one contract and passes one shared contract test (LSP). An interface is no wider than its consumer needs (ISP).
- `process`, `fs`, clock, randomness, spawn, importer and environment are injected (DIP). Hidden module-level `let` state is a finding.

**OOP.**
- State and the rules that guard it live together in one class with `#private` fields. Behaviour that reads another object's fields to decide something belongs on that object (tell, don't ask).
- A lifecycle held in several booleans is a State type or a single `phase` field over an `as const` union.
- Composition over inheritance: a subclass that only overrides to change one step is a Strategy passed in.
- Public surface is minimal: what a caller does not need is private or not exported.

**Patterns.** Branching on a kind should be a Strategy plus a registry. An optional collaborator checked with `?.` everywhere should be a Null Object. Construction that picks an implementation is a Factory. Equally, flag **overuse**: an abstraction with one trivial implementation and no second use.

**Type safety.** Every value needs a precise type; escaping the type system is a finding, even when it "works".
- `any` in any form (`any[]`, `Record<string, any>`, `Function`, `object`, `{}`, implicit any, `<any>`).
- `unknown` that is stored, returned or passed along. It is allowed only at a trust boundary (`JSON.parse`, network, env, `catch`, dynamic import) and must be narrowed there by a type guard or schema check.
- Assertions that silence the compiler: `as unknown as T`, `as T` on an unchecked value, non-null `!`, `@ts-ignore`, `@ts-expect-error`.
- Hacks around visibility or the API: bracket access to private fields, reading undocumented runtime internals, casts to reach hidden members.
- Missing values hidden by `?.`, `??` or `|| default` when the value must exist; unchecked array or record index results.
- Kinds modelled as bare `string` or `number` instead of a discriminated union, `as const` object or branded type; `switch` over a union without an exhaustive `never` check.
- Exported functions without explicit return types; unconstrained generics; fakes in tests cast with `as any` instead of implementing the real interface.

**Self-documenting code.**
- A reader can state what each function, class and module does from its name and signature alone. Names say intent (`refuseOversizeBody`), not mechanics (`handle2`, `process`, `doCheck`).
- Functions about 20 lines or fewer, one level of abstraction, early returns, no deep nesting, no boolean flag parameters, no dead code, no unused parameters.
- **No comments by default.** A comment above a block means the block should be a well-named function; a comment on a value means it should be a named constant. Allowed: a non-obvious *why* that code cannot express (a protocol rule with its RFC, a workaround with its reason, a security reason), and `/** … */` on a public export, which users read in their editor.
- Errors name the path or value that failed and keep the cause.

**Tests.** Failing test first; one behaviour per test, named as the behaviour; real code over mocks; contract tests for interfaces with several implementations; a differential test when a fast path exists; a test for each security rule below that the change touches.

**North star.** Does a hot path regress (benchmarks within 5 %)? Does it add a dependency? Does it make two behaviours?

## Security checklist

Everything from the network is hostile: the request line, headers, cookies, query, body, file names and sizes.

- **Limits on everything a client controls:** body size, header size and count, field and file count, part header size, nesting depth, keys in a store. An unbounded `Map`, array or loop over client input is Critical.
- **Prototype pollution:** objects built from client keys are null-prototype (`Object.create(null)`) and refuse `__proto__`, `constructor` and `prototype`; JSON goes through `parseJsonSafely`.
- **Paths:** a client-supplied path is decoded once, refuses `..`, `.`-prefixed segments, backslashes and null bytes, and is checked to stay inside its root after `realpath` (symlinks).
- **Header injection:** response header names and values are validated (no CR or LF); a value from the client is never copied into a header unchecked.
- **Secrets:** compared with `timingSafeEqual` on equal-length buffers; random values from `node:crypto` (`randomBytes`), never `Math.random`; signing keys have a minimum length and support rotation; secrets never reach logs, error bodies or the OpenAPI document.
- **Sessions and cookies:** `HttpOnly`, `Secure` (outside development) and `SameSite` by default; a new session id on login; a forged or unknown id is treated as no session without a store lookup; unsafe methods with a session are CSRF-checked.
- **Errors and logs:** client-submitted values are never echoed in error bodies; stacks and causes only in development; logs carry ids and paths, not request data.
- **Regular expressions** on client input are linear (no nested quantifiers that can backtrack catastrophically).
- **Fail closed:** when a check cannot decide (malformed input, missing config, a store error), the request is refused, not let through.
- **Resources:** timers cleared, streams and sockets destroyed on every exit path, including errors and early returns.
- **Dependencies:** a new runtime dependency is a finding unless the change says why and the bundle-size check passes.

## Red flags

| Thought while reviewing | Reality |
|---|---|
| "It is only used once, a literal is fine" | Name it. The name is the documentation. |
| "There is probably no constant for this" | Search `support/` and the feature folder first. Usually there is. |
| "It is a tiny helper, copying it is simpler" | Two copies drift. Move it to the owner and import it. |
| "A one-liner helper makes it read nicer" | If it only renames one expression used once, inline it or name the value. |
| "The comment explains it" | Rename or extract until no comment is needed. |
| "A pattern here is overkill" | If there is branching on a kind today, it is not overkill. If there is a single implementation, it is. |
| "The cast is safe, I know the shape" | Then write the type guard or schema check that proves it. |
| "`unknown` is safer than `any`" | Only if it is narrowed immediately. Passed around, it moves the bug to whoever reads it. |
| "No client would send that" | An attacker will. Bound it, validate it, test it. |
| "Tests pass, so it is fine" | Tests do not check naming, duplication, coupling, literals or attacker input. |
| "That is existing code" | Report it, tagged `existing`, and do not widen the fix. |

## Output format

```
### Strengths
### Findings
- [Critical|Important|Minor] file:line | rule (reuse / duplication / helper / magic value / modelling / type safety / S / O / L / I / D / OOP / pattern / readability / comment / security / test / north star)
  Code: <short quote>
  Why: <effect on a reader, a maintainer, an attacker or behaviour>
  Existing: <the type, constant or function to reuse, with file:line, when one exists>
  Change: <concrete fix>  | Risk: <public API? hot path?>
### Missing patterns / Overused abstractions
### Security
<each item of the security checklist the change touches: OK, or the finding>
### Verdict: Ready | With fixes | Not ready
```

Critical: broken behaviour, red tree, a security hole, a correctness risk. Important: duplicated logic, a type or constant redefined instead of reused, a SOLID, OOP or pattern break, a magic value in logic, a function over the size limit, `any`, an unsafe cast, a leaked `unknown`, a hidden missing value. Minor: a thin one-line helper, a comment that should be a name, naming polish.

Dispatching a reviewer subagent: give it this file's path, `docs/GUIDELINES.md`, the diff range and the instruction to stay read-only.
