# Kovex benchmarks

Every speed or weight claim about Kovex is recorded here with a date, the machine, and the method. Numbers from different sessions are not mixed in one comparison.

**What can be reproduced.** The throughput harness, the competitor servers (`raw`, `fastify`, `express`) and the memory probe are in this repository. `pnpm build` then `pnpm bench` runs the throughput comparison, `pnpm bench:compare` checks a change against a baseline, `pnpm bench:cost` measures what one request costs each server, and `pnpm bench:memory` measures resident memory at idle and after 10 seconds of load for the app built with `kovex build`, the same app unbundled, and raw `node:http`, then the install size (see `benchmarks/README.md`). The README makes no "faster than X" claim (see `docs/NORTHSTAR.md`).

**Which Kovex is measured.** Production runs the output of `kovex build`, so the headline Kovex rows from 2026-11-26 on measure that output ("built"). The unbundled app, as `kovex dev` and `node app.ts` run it, keeps its own row, labelled "unbundled (`kovex dev`, `node app.ts`)". Every Kovex row before 2026-11-26 is the unbundled app. A figure without a measurement is not written down.

**Correction, 2026-11-16.** Kovex's default configuration stopped each keep-alive connection after 1,000 requests and then answered 503. The load generator counts every reply as a request, so every Kovex throughput figure from 2026-11-14 and 2026-11-15 is invalid, and so is the Compression figure of -37.8 percent. The lead Kovex appeared to have over raw `node:http` was this artefact, not a faster server. The default is now unlimited (`maxRequestsPerSocket: 0`), and the corrected figures are below. Only 2xx replies are counted from this date on.

## Environment

| | |
|---|---|
| Machine | Apple M2 Pro, 10 cores (6 performance + 4 efficiency), 16 GB, macOS 15.6.1 |
| Node | 22.18.0 |
| Load generator | autocannon 8.0.0, 32 connections, on the same machine as the server |
| Mode | `NODE_ENV=production`, JSON logs, request access log off |
| Servers | Raw `node:http`, Fastify 5.12.8, Express 5.3.0 |

Because the load generator shares the machine, absolute numbers are lower than a dedicated rig would give. Compare rows within one table, not across tables. The 2026-11-16 runs were made while the machine's one-minute load average was between 8 and 15, so the spread between runs is wider than on an idle machine.

## HTTP throughput

Date: 2026-11-30, single round, Apple M2 Pro, Node 22.18.0, produced by `pnpm bench:cost --rounds 1 --seconds 5` on the head of `readiness/0.1`: 5 seconds per run, 32 connections, one round. Its result file was replaced by the three-round run below; the file as it was is in commit `10ad2f2`. The one-minute load average was 1.8 to 2.6. CPU is as defined above.

| Server | GET req/s | GET CPU µs per request | POST req/s | POST CPU µs per request |
|---|---|---|---|---|
| `raw` | 75,130 | 13.1 | 65,661 | 15.1 |
| `fastify` | 73,632 | 13.3 | 60,797 | 16.1 |
| Kovex, unbundled (`kovex dev`, `node app.ts`) | 65,354 | 14.9 | 55,683 | 17.6 |
| Kovex, built (`kovex build`) | 64,550 | 15.2 | 54,806 | 18.0 |

Promises per request, counted in separate runs: 6 on GET and 8 on POST in the whole process, and 5 and 7 from Kovex code alone (the number the request-cost budget test counts).

This is a single round, so no spread can be computed: every figure is indicative, and none carries a spread. Compared with the 2026-11-26 run below (unbundled Kovex GET 15.0 to 15.4 µs, built 15.3 to 15.4 µs), the 0.1 fixes show no CPU regression on GET, and the POST figures are within a few tenths of a microsecond of that run's. The requests-per-second figures are in the table above; the Fastify row is from the same run.

Date: 2026-11-30, result file `benchmarks/results/2026-11-30-cost.json`, Apple M2 Pro, Node 22.18.0, produced by `pnpm bench:cost` (three rounds, 8 seconds per run, 32 connections, servers alternating) on the release head. The machine was not idle: other applications were running, and the one-minute load average was 3.9 to 6.5 through the run. The spreads below are wide for that reason (up to 20.8 percent on raw GET), so treat these figures as indicative. A clean run on an idle machine is still to be done.

| Server | GET req/s (spread) | GET CPU µs per request (spread) | POST req/s (spread) | POST CPU µs per request (spread) |
|---|---|---|---|---|
| `raw` | 73,872 (20.8%) | 13.4 (10.5%) | 64,308 (9.5%) | 15.5 (5.6%) |
| `fastify` | 71,344 (17.5%) | 13.7 (6.0%) | 60,080 (1.2%) | 16.5 (1.0%) |
| Kovex, unbundled (`kovex dev`, `node app.ts`) | 64,218 (0.2%) | 15.3 (0.2%) | 54,676 (5.0%) | 18.0 (4.1%) |
| Kovex, built (`kovex build`) | 63,656 (4.2%) | 15.5 (3.7%) | 54,868 (1.8%) | 18.1 (1.7%) |

Date: 2026-11-30, the same run on an Azure `Standard_B2ts_v2` VM (x86_64, 2 vCPU, Node 22.18.0, region southeastasia), result file `benchmarks/results/2026-11-30-azure-cost.json`, `pnpm bench:cost` with three rounds, 8 seconds per run, on the release tree. The one-minute load average was about 2.1, and the spreads are 0.4 to 2.9 percent.

| Server | GET req/s (spread) | GET CPU µs per request (spread) | POST req/s (spread) | POST CPU µs per request (spread) |
|---|---|---|---|---|
| `raw` | 29,729 (2.5%) | 30.8 (1.8%) | 18,866 (2.4%) | 49.2 (1.2%) |
| `fastify` | 25,318 (2.1%) | 36.0 (2.7%) | 15,996 (0.8%) | 56.7 (1.5%) |
| Kovex, unbundled | 17,708 (2.6%) | 51.1 (2.9%) | 13,234 (0.6%) | 67.8 (1.2%) |
| Kovex, built | 17,860 (2.2%) | 50.9 (2.3%) | 13,274 (0.5%) | 67.6 (0.4%) |

Idle resident memory after start: `raw` 53.6 MiB, `fastify` 65.7 MiB, Kovex unbundled 76.5 MiB, Kovex built 58.1 MiB. The Kovex handler alone with a stub responder took 1.53 µs per request for `GET /users/42`.

This machine runs the load generator and the servers on the same two cores, so the gap between Kovex and raw is larger here (about 40 percent on GET) than on the Apple M2 Pro above (about 16 percent). The run shows the numbers are stable, and it does not measure server throughput on its own. A clean comparison needs the load generator on a separate machine or separate cores.

Idle resident memory after start on the Mac: `raw` 53.3 MiB, `fastify` 71.2 MiB, Kovex unbundled 75.1 MiB, Kovex built 57.2 MiB. The Kovex handler alone with a stub responder took 0.73 µs per request for `GET /users/42`.

Date: 2026-11-26, result file `benchmarks/results/2026-11-26-cost.json`, commit `45bd6ef` (the result file records the tree as dirty: the only uncommitted file was a new test that no server loads), Apple M2 Pro, Node 22.18.0, produced by `pnpm bench:cost --rounds 3`: 8 seconds per run, 32 connections, servers alternating, three rounds, median and spread `(max - min) / median`. The one-minute load average was 1.9 to 4.1 in the per-run lines the tool prints to the terminal, which are not kept in the result file; the result file records only the averages when the run ended: 3.45 over one minute, 3.78 over five and 4.17 over fifteen. CPU is the server process's user and system time divided by the requests it answered after a warm-up of 20,000 requests.

| Server | GET req/s | GET CPU µs per request | POST req/s | POST CPU µs per request |
|---|---|---|---|---|
| `raw` | 76,928 (spread 1.4%) | 12.92 (spread 1.4%) | 65,354 (spread 2.3%) | 15.28 (spread 2.2%) |
| `fastify` | 74,400 (spread 1.3%) | 13.28 (spread 1.3%) | 60,328 (spread 1.1%) | 16.41 (spread 1.0%) |
| Kovex, built (`kovex build`) | 64,296 (spread 0.9%) | 15.36 (spread 0.9%) | 55,484 (spread 0.5%) | 17.86 (spread 0.5%) |
| Kovex, unbundled (`kovex dev`, `node app.ts`) | 65,654 (spread 0.9%) | 15.03 (spread 0.8%) | 56,528 (spread 1.3%) | 17.52 (spread 1.4%) |

Counted in separate runs, because counting slows a server: promises per request 0 for raw, 2 for Fastify, 6 on GET and 8 on POST for both Kovex builds (every promise created in the process per request; the promises created by Kovex code alone, which the request-cost budget test counts, are 5 and 7); `Error` objects per request 0 for every server; reply header bytes 163 (raw), 171 (Fastify) and 222 (Kovex) on GET, 5 more on POST for each.

Every spread is under 5 percent. Within this run the built Kovex is 16.4 percent below raw and 13.6 percent below Fastify in requests per second on GET, and 15.1 and 8.0 percent below on POST. It spends 2.44 µs more CPU than raw per GET and 2.58 µs more per POST. The built app costs 0.33 µs more per GET and 0.35 µs more per POST than the unbundled one, in all three rounds (GET 15.3 to 15.4 against 15.0 to 15.1 µs); the cause is not measured. This run is not compared with the tables below, which used a different tool and a higher load.

**Before the 0.1 fixes, not current.** The table below was measured at tree `f9ddd03` on 2026-11-26, at a one-minute load average of 9 at the end of the run and before the 0.1 fixes, so its Kovex rows (47,027 and 43,635 requests per second) do not describe the current code and are not comparable with the sections above. It is kept as a record.

Date: 2026-11-26, result file `benchmarks/results/2026-11-26.json`, tree `f9ddd03`, Apple M2 Pro, Node 22.18.0, produced by `pnpm bench --servers kovex,raw,fastify,express --rounds 3`. Load average when the run ended, from the result file: 8.99 over one minute, 11.91 over five, 14.74 over fifteen; the load during the run was not recorded, and a reading of 17.9 before it was taken from the shell.

| Server | GET /users/:id req/s | POST /users req/s |
|---|---|---|
| `raw` | 66,755 (spread 0.6%) | 58,495 (spread 0.8%) |
| `fastify` | 66,363 (spread 0.5%) | 54,851 (spread 1.4%) |
| `kovex` | 47,027 (spread 3.1%) | 43,635 (spread 2.2%) |
| `express` | 17,024 (spread 3.2%) | 15,051 (spread 1.4%) |

Every spread is at or under 5 percent, so within this run Kovex is 29.6 percent below raw and 29.1 percent below Fastify on GET, and 25.4 and 20.4 percent below on POST. The load average was above 2, so absolute numbers are low. The run is not compared with the 2026-11-16 table below.

Date: 2026-11-16, result file `benchmarks/results/2026-11-16.json`, produced by `pnpm bench`: 10 seconds, 32 connections, 3 rounds, servers alternating, successful replies only. Same two routes on every server: `GET /users/:id` returns `{ id }`, and `POST /users` parses a small JSON body and returns it with status 201. Kovex ran with the unlimited default for requests per socket. The one-minute load average was 10 to 11 during the run, and the spreads were 4.6 to 21.9 percent, above the 5 percent this document asks for. Treat the run as indicative only; a rerun on a quiet machine with more rounds is needed before any figure is published, and this table was not re-measured in this change.

| Server | GET /users/:id req/s | POST /users req/s |
|---|---|---|
| `raw` (`node:http`) | 62,750 (spread 4.8%) | 56,554 (spread 4.6%) |
| `fastify` (5.12.8) | 64,055 (spread 6.5%) | 52,452 (spread 17.3%) |
| `kovex` | 51,024 (spread 12.4%) | 47,137 (spread 6.8%) |
| `express` (5.3.0) | 15,788 (spread 21.9%) | 14,613 (spread 20.7%) |

Notes:

- Kovex is below raw `node:http` on both routes. It is not above it: the earlier lead was the 503 artefact in the correction above.
- Run-to-run spread and the load average make the size of the gap uncertain; its existence is not.
- The harness holds only the servers in the table, so the document makes no claim about any other framework.

## Where the time goes

2026-11-26, commit `45bd6ef`, Apple M2 Pro, Node 22.18.0. A component is named here only when a profile shows it at 10 percent or more of request time.

**The gap, split by layer.** From the `pnpm bench:cost` run in the throughput section. The app layer is Kovex's handler (router, pipeline, `ContentNegotiation`, the route handler and the reply) driven in-process with a stub responder and no socket: 300,000 `GET /users/42` requests after 30,000 of warm-up. The transport adapter and the extra header bytes are what remains.

| Per GET request | CPU µs |
|---|---|
| Raw `node:http` (the floor) | 12.92 |
| Kovex app layer, in-process | 0.69 |
| Transport adapter and the 59 extra reply header bytes (the rest) | 1.42 |
| Kovex unbundled, total | 15.03 (2.11 above raw) |
| Kovex built, total | 15.36 (2.44 above raw) |

POST is not split: the app layer is measured for GET only. On POST the unbundled app is 2.24 µs above raw and the built app 2.58 µs.

**The profile.** Each server was run with `node --cpu-prof --import scripts/lib/profile-exit.mjs` under 10 seconds of `GET /users/1` from 32 connections, and the self time was totalled by source file. Two profiles each of raw and of the unbundled Kovex, one each of Fastify and of the built Kovex; the one-minute load was 2.6 to 3.3. The shares below are of the main thread's busy time (idle excluded). Profile time is main-thread time only, so its per-request figures are not compared with the CPU column above.

| Server | Node's `writev` system call | Kovex's own code, all files |
|---|---|---|
| Raw | 54.0%, 54.7% (5.1 and 5.6 µs per request) | none |
| Fastify | 49.6% (5.7 µs) | none |
| Kovex unbundled | 48.1%, 47.2% (6.3 and 6.5 µs) | 11.8%, 12.3% |
| Kovex built | 48.5% (6.1 µs) | 12.3% |

- The one component at 10 percent or more in every server is Node's `writev`: the system call that writes the reply to the socket. Every server makes exactly one `writev` call per request (counted over 20,000 requests each). Kovex's call takes 0.7 to 1.4 µs longer per request than raw's in these profiles. Its reply is 232 bytes, against 183 for raw and 181 for Fastify. Why the call takes longer has not been measured.
- Kovex's own code is 11.8 to 12.3 percent of busy time in total, and no single Kovex file reaches 10 percent (the largest, `http/node-transport.js`, is 4.5 and 4.8 percent). So no Kovex component is named.
- The 0.33 µs between the built and the unbundled app is smaller than these profiles can resolve.

To repeat it on a quiet machine (no other server or benchmark process running): `pnpm build`, then `pnpm bench:cost --rounds 3` for the split. For a profile, start a server from `benchmarks/servers/` with `node --cpu-prof --cpu-prof-dir=<directory> --import scripts/lib/profile-exit.mjs`, so that SIGINT exits normally and the profile is written. Load it for 10 seconds, send SIGINT, and total the self time by source file from the `.cpuprofile`.

## What was tried on 2026-11-26

Apple M2 Pro, Node 22.18.0, autocannon with 32 connections, on the unbundled `benchmarks/servers/kovex.mjs`. CPU is per request, as in the throughput section.

| Change | Commit | Measured effect | Spread of the rounds with the change taken out (GET / POST µs) | Kept |
|---|---|---|---|---|
| No `Error` built for every request, and no body collection for a request without a body | `4a05a3a` | GET from 48.1k to 51.8k req/s before, to 62.7k to 64.0k after. CPU per request from 19.0 to 19.7 µs, to 15.4 to 15.6 µs. Three alternating rounds, one-minute load 3.4 to 6.3 | not applicable (before and after, not leave-one-out) | yes |
| The request stays synchronous until a stage returns a promise: promises from Kovex code per GET 15 to 5, per POST 17 to 7 | `b9786d0` | GET -0.30 µs, POST -0.41 µs per request | 0.26 / 0.27 | yes |
| The router decodes only the segments that contain a percent escape | `e9dee65` | GET +0.02 µs, POST +0.04 µs | 0.10 / 0.20 | no, reverted in `6a05c7c` |
| The router captures params on a stack and builds the params object once | `e1c5547` | GET -0.03 µs, POST -0.11 µs, within the spread | 0.17 / 0.34 | yes, restored in `45bd6ef` for correctness: without it, a param name repeated in one pattern loses its outer capture when a wildcard answers (a router test pins this) |
| The router walks the path by index instead of splitting it | `8039824` | GET -0.11 µs, POST -0.06 µs | 0.18 / 0.21 | no, reverted in `d92a211` |
| Request headers are copied from `Object.keys` | `73f9321` | GET -0.05 µs, POST -0.10 µs | 0.26 / 0.28 | no, reverted in `cee58ab` |
| The reply head goes to `writeHead` as a flat name and value array | `b4f2f18` | GET -0.07 µs, POST -0.12 µs | 0.16 / 0.43 | no, reverted in `89d5d1c` |
| Keep-alive is read from the response instead of parsing `Connection` again | `3914947` | GET -0.26 µs, POST -0.07 µs | 0.36 / 0.43 | no, reverted in `806dd89` |

The first row compares the commit before `4a05a3a` with `4a05a3a`. The other rows were measured leave-one-out at `3914947`: the head, then the head with that one change taken out, in five alternating rounds of 8 seconds, after one discarded warm-up round. A negative effect means the change saves CPU. The rule was to keep a change whose saving is larger than the spread between rounds on at least one route, with no route more than 5 percent slower. Only `b9786d0` passed: the spreads were 0.09 (head) and 0.26 µs on GET and 0.21 (head) and 0.27 µs on POST. Every other effect was 0.13 µs or less, except the keep-alive change on GET, which failed against its own spread of 0.36 µs. A second set of five rounds agreed on every decision. The one-minute load was 3.2 to 5.6, except one round that reached 9.2; every decision stays the same without that round. The keep-alive change on GET is the closest call, and it is worth measuring alone on a quiet machine.

## Decided against, with the data

- **Worker threads for request work.** Handing one small job to a worker thread and back costs 10.8 µs. A whole Kovex request costs 15.4 µs of CPU, and the same JSON job costs 0.08 µs on the main thread. Moving request work to a worker would make every request slower. These figures come from an earlier scratch measurement on 2026-11-26 (a script outside this repository, 20,000 round trips after 2,000 of warm-up; the 15.4 µs is the Kovex request at `dc7ef1c`). They were not re-run in this change, and the load and the spread were not recorded. Heavy one-off jobs, such as password hashing and large compression, already run on libuv's thread pool through Node's asynchronous `crypto` and `zlib`.
- **More concurrency inside a request.** Node already serves many requests at once on one thread; the 32 benchmark connections are concurrent. Kovex's extra promises were overhead, not parallelism, and removing them (`b9786d0`) is what saved CPU.
- **Clustering as a fix for the gap.** One process per core multiplies throughput for raw `node:http`, Fastify and Kovex alike, so it does not close the gap between them. It also multiplies memory by the number of processes. It is a deployment choice (see `docs/deployment.md`), not a fix for the cost of a request.

## Memory

Resident set size (RSS) read by `pnpm bench:memory` (`scripts/bench-memory.ts`, `scripts/lib/gc-probe.mjs`). Idle is the RSS after start; loaded is the RSS after 10 seconds of `GET /users/1`, both read after a forced collection. The Kovex app is `benchmarks/servers/kovex-app.mjs` (with `ContentNegotiation`), built with `kovex build` the way `pnpm bench:cost` builds it, and the same app unbundled.

Date: 2026-11-26, commit `45bd6ef` with the `bench:memory` change that adds the built app (the servers are unchanged), Apple M2 Pro, Node 22.18.0, two consecutive runs; the one-minute load average was 3.3 to 4.2. Not recorded in a result file.

| | Idle RSS | Loaded RSS | Growth |
|---|---|---|---|
| Raw `node:http` | 51.7, 52.0 MiB | 98.2, 90.8 MiB | +46.5, +38.8 MiB |
| Kovex, built (`kovex build`) | 58.0, 55.6 MiB | 103.2, 115.3 MiB | +45.2, +59.7 MiB |
| Kovex, unbundled (`kovex dev`, `node app.ts`) | 86.3, 84.7 MiB | 109.3, 106.5 MiB | +22.9, +21.7 MiB |

The `pnpm bench:cost` run in the throughput section read idle memory after two forced collections: resident 51.1 MiB for raw, 69.2 for Fastify, 56.3 for the built Kovex and 82.3 for the unbundled Kovex; heap used 6.0, 9.1, 7.5 and 12.8 MiB.

- **At idle, the built app is 3.6 to 6.3 MiB above raw `node:http`** (5.2 MiB in the `bench:cost` run). The unbundled app is 32.7 to 34.6 MiB above raw. Production runs the built app.
- **Most of the unbundled app's extra memory is loading many files.** These figures come from an earlier scratch measurement on 2026-11-26 at `dc7ef1c` (three starts each, a script outside this repository); they were not re-run in this change, and the load and the spread were not recorded. The unbundled app loads 78 Kovex modules and 682 `typebox` files, and the built app loads one file (221,939 bytes at `45bd6ef`); `typebox/compile` alone adds 30 MiB of resident memory as 680 separate files, and 4.4 MiB as one bundled file.
- **Loaded RSS is not compared between servers.** It varied by up to 12 MiB between the two runs of one server, which is more than the differences between servers.

History: the unbundled app on 2026-11-21, two consecutive runs, the second kept, one-minute load average 14 to 19:

| | Idle RSS | Loaded RSS | Growth |
|---|---|---|---|
| Raw `node:http` | 52.7 MiB | 86.3 MiB | +33.6 MiB |
| Kovex, unbundled | 84.6 MiB | 120.1 MiB | +35.5 MiB |

2026-11-26, `pnpm bench:memory`, one run, tree `f9ddd03`; not recorded in a result file: Kovex unbundled 80.6 MiB after start and 120.0 MiB after load; raw `node:http` 52.9 MiB and 101.3 MiB. Load not recorded.

The 2026-11-21 figures and the 2026-11-14 table were taken with different methods (`ps` then, `bench:memory` after a forced collection now), so they are not comparable. The table below is from 2026-11-14, measured before the correction above, and was not repeated: its Fastify row and its heap columns are kept for reference only.

| | Idle RSS | Idle heap | Loaded RSS | Loaded heap | Growth |
|---|---|---|---|---|---|
| Raw `node:http` | 47.6 MB | 8.4 MB | 79.3 MB | 24.4 MB | +32 MB |
| Fastify | 67.3 MB | 18.4 MB | 85.8 MB | 28.6 MB | +18.5 MB |
| Kovex | 52.5 MB | 11.6 MB | 87.0 MB | 26.6 MB | +34.5 MB |

What is known:

- **Most of the growth is Node's own.** Raw `node:http` grows by a similar amount. On 2026-11-21 Kovex grew by 35.5 MiB under load against raw's 33.6 MiB: 1.9 MiB more (see the table above).
- **A past cause, fixed.** A getter written inside an object literal allocated a new function for every request and cost about 25 to 30 MB under load. It now lives on a class prototype.
- **Retained heap is checked by a test, not measured by a benchmark.** `packages/build/test/memory.e2e.test.ts` builds `examples/aot/app.ts` with `kovex build`, runs four rounds of 20,000 requests (3,000 when every request closes its connection) in six scenarios with the default of unlimited requests per connection, and fails if the heap after a forced collection grows by more than 1 MiB from the first round to the last. It passed in the test run of 2026-11-26 at `45bd6ef` plus the `bench:memory` change. No heap figure under longer load has been measured with the unlimited default, so the earlier "no leak" claim (heap snapshots under the old 1,000-request limit) is withdrawn.

## End-to-end with a database

The same two routes, backed by a real SQLite file (`node:sqlite`, synchronous prepared statements, 1,000 seeded rows). Date: 2026-11-16, median of three rounds, successful replies only, same machine and load as the HTTP table.

| Server | GET req/s | Idle RSS | Loaded RSS |
|---|---|---|---|
| Raw `node:http` | 44.1k | 49.3 MB | 98.7 MB |
| Fastify | 43.2k | 65.8 MB | 100.1 MB |
| Kovex (content negotiation and validation) | 31.6k | 79.0 MB | 106.4 MB |
| Express | 14.6k | 58.3 MB | 119.3 MB |

Notes:

- Kovex with validation is 28 percent below raw `node:http` on GET (31.6k against 44.1k). This is measured, not explained.
- Kovex with content negotiation only has no usable result from this run.
- `POST` is not compared. Every server lands at about 2.6k to 3.2k req/s, which is SQLite's insert path, not the framework.
- `node:sqlite` is experimental in Node, and its calls block. An asynchronous driver would behave differently.

Superseded: the 2026-11-15 table (Kovex GET 80.5k and 68.5k) was counted with the 503 artefact described above and is invalid for Kovex.

## Developer loop

Date: 2026-11-11, commit `f87fdc7`. Native type stripping, no tsx.

| Measure | Budget | Result |
|---|---|---|
| Cold start to `listening`, full `kovex dev` | 350 ms | 308 to 321 ms |
| Cold start, dev child alone | 250 ms | 245 to 248 ms |
| Edit to new response, median of 20 | 150 ms | 117 ms |
| Crash to serving, isolated | 1000 ms | median 462 ms on 2026-11-11; not measured again, not asserted |
| Type error printed after a save | 2000 ms | about 50 ms |
| Exit after an interrupt | 2000 ms | enforced by `packages/build/test/dev.e2e.test.ts` |
| Heap growth at the reload cap (29 reloads) | under 50 MB | 38.5 MB projected |

Open: after repeated consecutive crashes the restart backoff exceeds one second by design (200 ms to 2 s).

The three budgets in milliseconds (1000 ms crash recovery, 2000 ms exit after an interrupt, 2000 ms type error after a save) are constants in `packages/build/test/helpers/dev-budgets.ts`; `packages/build/test/benchmarks-doc.test.ts` reads them, so this page cannot drift from them. The end-to-end test enforces the interrupt and type-error budgets; for the crash it asserts only that the server serves again within its own timeout (`CRASH_RECOVERY_TIMEOUT_MS`), because a wall-clock bound fails under the load of the parallel suite. In 0.1 no script measures or asserts the 1000 ms crash budget; the figure above is the 2026-11-11 measurement.

## Validation fast path

33 of 36 schemas in the test corpus compile to a generated fast path (91.7 percent, as recorded on 2026-11-19 in `packages/build/test/corpus-parity.test.ts`). The rest fall back to the generic TypeBox path and give the same answers. A differential test over the whole corpus enforces that.

## Bundle size

Date: 2026-11-21, tree at `26ae6c3` plus the change that gives each plugin its own entry point, Apple M2 Pro, Node 22.18.0. The basic example (`examples/basic/main.ts`) bundled minified with esbuild, as one `server.mjs`: 215,715 bytes raw, 61,678 bytes gzip. The same example at `26ae6c3` alone measured 224,033 bytes raw and 65,197 bytes gzip, so the example no longer carries the plugins it does not import. The gzip ceiling enforced by `packages/build/test/bundle-size.test.ts` was 65536 bytes (the measurement plus 5 percent, rounded up to a whole KiB). This is the Task 2 measurement, kept as history.

Date: 2026-11-22, Apple M2 Pro, Node 22.18.0, one-minute load average 8.3 (the measurement was repeated on 2026-11-22 at that load and gave the same bytes). Trees `c9d23a8` and `2e2394c` measure the same, because `2e2394c` changes only documentation and examples. The same example bundled the same way: 218,425 bytes raw, 62,792 bytes gzip. The measurement plus 5 percent is 65,932 bytes, which rounded up to a whole KiB is 66560 bytes, so the rule now gives 66560 where the Task 2 row gave 65536. The ceiling in `packages/build/test/helpers/bundle-ceiling.ts` moved from 65536 to 66560 bytes. The growth over the Task 2 row is the `Static` plugin and the session changes that the basic example reaches.

Superseded: the 2026-11-13 figures (215,953 bytes raw, 61,097 bytes gzip) measured an example app built with `kovex build`, a different app and build path, so they are not comparable with this row.

## Response modes

2026-11-18, Apple M2 Pro, Node 22.18.0, the harness in `benchmarks/` with `--servers kovex-off,kovex-strip,kovex-enforce --rounds 5`: 10 seconds, 32 connections, servers alternating, successful replies only. Both routes declare their response (`GET /users/:id` a 200 with one string field, `POST /users` a 201 with three), and the three servers differ only in the `responses` option. One-minute load average fell from 13.4 to 7.2 during the run. The result file is `benchmarks/results/2026-11-18-responses.json`.

| Mode | GET /users/:id req/s | Change | POST /users req/s | Change |
|---|---|---|---|---|
| `off` | 47,591 (spread 1.1%) | none | 43,809 (spread 1.8%) | none |
| `enforce` (default) | 47,135 (spread 1.0%) | -1.0 percent | 43,661 (spread 2.4%) | -0.3 percent |
| `strip` | 40,487 (spread 0.7%) | -14.9 percent | 35,208 (spread 2.0%) | -19.6 percent |

Paired within each round (the mode against `off` of the same round): `enforce` GET -1.1 to -0.5 percent, POST -0.6 to +0.2 percent; `strip` GET -15.4 to -14.5 percent, POST -21.0 to -18.4 percent.

Notes:

- `enforce` is inside the spread of the run on both routes. A reply that fits its contract costs one compiled check; the reply is not copied.
- `strip` copies every reply before it removes the undeclared properties, and that copy is what it costs. It is the mode to choose when a handler returns more than it declares on purpose, not the cheap one.
- Both schemas are small and flat. A large or deeply nested response schema has not been measured.

Ruling: `enforce` is the default and its validators are compiled at run time, on the first reply of each route. `@kovex/build` does not generate response validators: the ceiling for doing so was a cost above 15 percent, and the measured cost is 1 percent.

Superseded: the 2026-11-15 table (`off` 77,491, `strip` -13.5 percent, `check` -12.8 percent) counted 503 replies and is invalid; the `check` mode it measured no longer exists, and the ruling it carried (enforcement opt-in, default `'off'`) is replaced by the one above.

## Compression plugin

2026-11-16, Apple M2 Pro, Node 22.18.0. GET of a 1,581-byte JSON reply (243 bytes with gzip, 166 bytes with brotli at quality 4), `Accept-Encoding` set to the encoding under test, 32 connections, 6 s, five alternating rounds (off, gzip, brotli), the default server configuration, successful replies only (every run had zero non-2xx replies). One-minute load average between 7.9 and 9.5 during the runs. Scratch apps built from the working tree, one process per run.

| Mode | Requests per second (runs) | Median | Change |
|---|---|---|---|
| no plugin | 47,083 / 47,264 / 46,667 / 47,211 / 47,419 | 47,211 (spread 1.6 percent) | none |
| `Compression`, gzip only | 22,072 / 21,859 / 22,093 / 22,101 / 21,939 | 22,072 (spread 1.1 percent) | -53.2 percent |
| `Compression`, brotli only, quality 4 | 21,571 / 21,835 / 22,077 / 21,728 / 22,456 | 21,835 (spread 4.1 percent) | -53.8 percent |

Paired within each round (the off run against the on run of the same round): gzip -52.7 to -53.8 percent, brotli -52.6 to -54.2 percent. Brotli at quality 4 costs the same as gzip here. Quality 11 was not benchmarked in the repo.

Earlier rerun the same day, with a scratch harness that counted 2xx replies, measured -48 to -61 percent in paired runs (40.3k without, 20.1k with) under a heavier machine load. Both reruns put the cost far above the 5 percent threshold.

Ruling: `Compression` is opt-in only. Install it when bandwidth matters more than requests per second, or compress at a reverse proxy.

Superseded: the earlier table (-37.8 percent, 78,861 to 49,076) counted 503 replies and is invalid.

## Plugin costs

2026-11-21, Apple M2 Pro (10 cores), Node 22.18.0, the harness in `benchmarks/` with `--servers kovex,kovex-session,kovex-static --rounds 5`: 10 seconds, 32 connections, servers alternating, successful replies only (every run had zero non-2xx replies). The tree was `c9d23a8` plus the uncommitted harness change for these servers. One-minute load average between 6.5 and 8.2 in the runner's per-run lines, 7.1 before the run and 7.3 after. The result file is `benchmarks/results/2026-11-21-plugins.json`.

| Server | Route | Requests per second (runs) | Median | Change |
|---|---|---|---|---|
| `kovex` | `GET /users/:id` | 47,254 / 47,961 / 47,638 / 48,205 / 47,297 | 47,638 (spread 2.0 percent) | none |
| `kovex-session` | `GET /users/:id`, valid session cookie | 37,802 / 37,505 / 37,471 / 34,340 / 36,328 | 37,471 (spread 9.2 percent) | -21.3 percent |
| `kovex-static` | `GET /assets/app-3f9a1c2b.js`, 931 bytes | 12,946 / 12,885 / 12,819 / 12,086 / 12,718 | 12,819 (spread 6.7 percent) | not comparable |

`kovex-session` adds `Session` to `kovex` and sends the cookie of a session the server created at start, so every request is one store read and no write. Its spread is above 5 percent, so the figure is indicative; rerun on a quieter machine before quoting it. `kovex-static` serves a file from disk through `Static` with the default configuration: a different route and different work from the JSON rows, so no percentage is given. The two plugin servers, `kovex-session` and `kovex-static`, are opt-in through `PLUGIN_SERVERS` and are not in the default list. `Cookies`, `Forms` and `Uploads` are not measured individually.

## Method rules

- One change at a time, measured before and after.
- Alternating runs, never "all of A then all of B".
- Count only 2xx replies. A limit on requests per connection makes a load generator count error replies as throughput.
- A clean build for memory measurements. A TypeScript loader adds about 30 MB and invalidates the numbers.
- Record the date, the machine, the one-minute load average and the spread next to every number.
