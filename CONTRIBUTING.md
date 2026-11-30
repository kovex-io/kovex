# Contributing to Kovex

Thank you for helping. Kovex is pre-alpha, so please open an issue to discuss anything larger than a bug fix before you write code.

## Set up

```sh
git clone https://github.com/kovex-io/kovex.git
cd kovex
pnpm install
pnpm build                         # once after cloning: the tests and the type check read the built packages
pnpm typecheck && pnpm test
```

You need Node 22.18 or newer and pnpm 10. Both commands must pass before you open a pull request.

## How we work

1. **Read** [`docs/NORTHSTAR.md`](docs/NORTHSTAR.md) and [`docs/GUIDELINES.md`](docs/GUIDELINES.md). They are short, and guard tests enforce most of the rules.
2. **Write the failing test first** and watch it fail for the right reason.
3. **Look for what already exists.** Before adding a type, constant, message or helper, search for one with the same meaning. Status codes, headers, media types, error codes, sizes and durations are already defined in `packages/core/src/support/`, and a type can usually be derived from an existing one. If you find the same logic in two places, move it to one home rather than writing a third copy.
4. **Make it pass** with the smallest change that reads well:
   - functions stay around 20 lines or fewer;
   - there are no magic values, `any`, or unchecked casts;
   - data is modelled as typed objects and classes, not loose values;
   - the code explains itself through names, so it needs no comments.

   [`docs/GUIDELINES.md`](docs/GUIDELINES.md) explains each rule and why we follow it.
5. **Think like an attacker** if your change reads anything a client sends: bodies, headers, cookies, file names, paths. Section 8 of the guidelines lists what to check, and each rule you touch needs a test that sends the hostile input.
6. **Walk the checklist** in [`docs/REVIEW.md`](docs/REVIEW.md) on your own diff.
7. **Measure** if you touched a hot path (connection handling, routing, request handling, validation). A regression of more than 5 percent needs a reason in the pull request. Record numbers with the date and machine in [`docs/benchmarks.md`](docs/benchmarks.md).

## Branches and changesets

- Open pull requests against `dev`, the default branch. `main` is the release branch and only takes pull requests from `dev`.
- Every pull request adds a changeset. Run `pnpm changeset`, pick the bump and write one or two sentences for the changelog. For a change users cannot see (CI, tests, internal docs), run `pnpm changeset --empty`. CI fails a pull request without one.
- `@kovex/core` and `@kovex/build` share one version, so a changeset for one bumps both.
- While Kovex is `0.x`, a breaking change is a `minor` bump and everything else is a `patch`.

How releases are cut is in [`RELEASING.md`](RELEASING.md).

## Pull requests

- Keep them small and focused. One behaviour per pull request is ideal.
- Use conventional commit messages: `feat(core): ...`, `fix(build): ...`, `refactor(core): ...`, `docs: ...`, `test: ...`.
- A new runtime dependency needs a written reason and a bundle-size check.
- Adding a public export needs a maintainer's decision. The export list is checked by `packages/core/test/exports.test.ts`.
- A new plugin touches more than its own folder: the package exports, the TypeScript paths, the export list, `docs/plugins.md` and the changelog. The full list is in [`.claude/skills/kovex-add-plugin/SKILL.md`](.claude/skills/kovex-add-plugin/SKILL.md).
- Do not commit scratch files, local tool configuration, or benchmark output.

## Reporting bugs

Open an issue with the Node version, a minimal reproduction, what you expected and what happened. For security problems, **do not open a public issue**; follow [`SECURITY.md`](SECURITY.md).

## License

By contributing you agree that your contribution is licensed under the [MIT License](LICENSE).
