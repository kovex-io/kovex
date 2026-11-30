# Code review checklist

Use this for every pull request and before every commit. Mechanical rules are enforced by guard tests in `packages/*/test`; this checklist covers what tests cannot see: missing patterns, broken SOLID boundaries, unclear names and hidden coupling. The rules themselves are in `docs/GUIDELINES.md` and the goals in `docs/NORTHSTAR.md`.

**Violating the letter of a rule is violating its spirit.** A literal hidden in a template string, a one-off `if` chain on a kind, or a comment that explains unclear code are all findings.

## Procedure

1. Run `pnpm typecheck && pnpm test`. A red tree is a critical finding; stop and report it.
2. Read the diff or the named files completely before judging.
3. For every new type, constant, message, regex or helper, search the package for an existing one with the same meaning, and for a function that already does the same work.
4. Walk the checklist below for every changed function and module, and the security checklist in `docs/GUIDELINES.md` section 8 for every change that touches request input, files, crypto, cookies, sessions, logs or errors.
5. Confirm each suspected defect in the code, and with a failing test when behaviour is involved, before reporting it as critical.
6. Report each finding with its location, the rule, the effect, the existing code to reuse when there is one, and the concrete fix.

## Checklist

**Reuse.** A new type, constant, message or helper that already exists under another name is a finding. Statuses, headers, methods, media types, error codes, log events, sizes and durations live in `packages/core/src/support/`. A type that copies another type's fields is derived from it.

**Duplication.** Two functions with the same body or rule become one, owned by the module the rule belongs to. A constant used by several modules of a feature lives in that feature's constants module; across features, in `support/`.

**Helpers.** A private one-line helper that only renames or forwards one expression and is used once is inlined or becomes a named constant. A reused one-line rule lives with its data, as a method or an export of the owning module.

**Magic values and modelling.** Any literal number, string, regular expression, flag, path, exit code, environment name or message in logic must be a named constant or a catalogue entry. Check template strings and `throw new Error(...)` too. Closed sets are `as const` objects with a derived union type; related constants are grouped in one object per feature; plain data is a `readonly` interface; data with invariants is a class.

**OOP.** State lives with the rules that guard it, in a class with private fields. A lifecycle held in several booleans is one phase or a State type. Composition over inheritance. The public surface is minimal.

**SOLID.**
- One reason to change per module. A function that mixes levels (parsing, policy, I/O) is a finding.
- A new kind of thing is added by a registry entry, not by editing a branch.
- Every implementation of an interface honours one contract. Interfaces are no wider than their consumers need.
- Process, filesystem, clock, spawn, importer and environment are injected. Hidden module-level `let` state is a finding.

**Patterns.** Branching on a kind should be a strategy plus a registry. A lifecycle held in booleans should be a state. An optional collaborator checked with `?.` everywhere should be a null object. Equally, flag overuse: an abstraction with one trivial implementation and no second use.

**Type safety.**
- No `any` in any form, including `any[]`, `Record<string, any>`, `Function`, `object`, `{}` and implicit `any`.
- `unknown` only at a trust boundary (`JSON.parse`, network, environment, `catch`, dynamic import), narrowed there by a type guard or a schema check. Never stored, returned or passed along.
- No assertions that silence the compiler: no `as unknown as T`, no `as T` on an unchecked value, no non-null `!`, no `@ts-ignore`.
- No bracket access to private fields and no reading undocumented runtime internals.
- No `?.`, `??` or `|| default` hiding a value that must exist. Unchecked array and record lookups are findings.
- Kinds are modelled as discriminated unions, `as const` objects or branded types, and `switch` over a union ends in an exhaustive `never` check.
- Exported functions declare their return types. Generics are constrained. Test doubles implement the real interface.

**Readable without documentation.**
- A reader can state what each function does from its name and signature.
- Functions of about 20 lines or fewer, no deep nesting, no boolean flag parameters, no dead code, no unused parameters.
- No comments by default. A comment is allowed only for a non-obvious reason the code cannot express (a protocol rule, a workaround, a security reason) and as `/** … */` on a public export. A comment that restates the code means the name is wrong.
- Errors name the path or value that failed and keep the cause.

**Tests.** The failing test comes first. One behaviour per test. Real code over mocks. A contract test for every interface with several implementations. A differential test wherever a fast path exists.

**North star.** Does a hot path regress (benchmarks within 5 percent)? Does the change add a dependency? Does it create two behaviours?

## Severity

- **Critical:** broken behaviour, a red tree, a correctness or security risk.
- **Important:** duplicated logic, a type or constant redefined instead of reused, a SOLID, OOP or pattern break, a magic value in logic, a function over the size limit, `any`, an unsafe cast, a leaked `unknown`, a hidden missing value.
- **Minor:** a thin one-line helper, a comment that should be a name, naming polish.

Report an `existing` problem you did not introduce as such, and do not widen the fix.
