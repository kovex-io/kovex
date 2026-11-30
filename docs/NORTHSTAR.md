# Kovex North Star

Kovex is a backend framework for Node that is **pleasant to develop with, light, and does its work at build time where it can**. Speed is a goal it is measured against, not a claim it makes until the benchmarks show it.

## What we want

| Pillar | Promise | How we measure it |
|---|---|---|
| Better DX | Save a file and the running server shows the change, with no manual restart. A bad edit never takes the server down. Mistakes are caught when you type, not in production. | Edit-to-new-response time, crash-to-serving time, time until a type error is printed. Budgets live in `docs/benchmarks.md` |
| Fastest | Start quickly, answer quickly. Work is done once at build time when it can be. | Cold start to `listening`, requests per second, validation cost per request, compared with the recorded baseline |
| Lightweight | Small install, small bundle, few dependencies, low memory. | Bundle size (raw and gzip) of `kovex build` output, dependency count, resident memory at idle |

## How we get there

1. **Evaluate, then bundle.** `kovex build` imports the real app, reads its routes and schemas, generates artifacts, and bundles one file with esbuild. No source analysis guesses.
2. **One behaviour, two speeds.** Generated artifacts are a cache over the generic path. If an artifact is missing or does not apply, the generic path runs and gives the same answer. A differential test enforces this.
3. **Dev is a live loop.** A supervisor keeps the process alive, hot-swaps route and controller modules, and falls back to a full restart for configuration or entry changes. Type errors appear beside the server.
4. **Measure before optimising.** A component is optimised only when it is at least 10 % of request time. Every speed claim in a document has a number and a date.
5. **Small core.** `@kovex/core` has no build-time dependencies. New capability arrives as a plugin or in `@kovex/build`.

## What we will not do

- Ship two behaviours (a fast one that differs from the generic one).
- Claim "faster than X" without a benchmark against X in the repo.
- Grow the dependency list for convenience.
- Trade readable code for a micro-optimisation that was not measured.

## Definition of done for any change

It serves at least one pillar, keeps the others from regressing (benchmarks within 5 %), and passes the review in `docs/REVIEW.md`.
