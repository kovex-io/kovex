# VM load test

Load-test assets for comparing Kovex with raw `node:http`, Fastify and Express on one small VM. The load generator runs on another machine; results are relative to that network.

## Database

`db/up.sh` is idempotent. Copy `db/` to the VM and run it there:

```sh
scp -o BatchMode=yes -r benchmarks/load/db azureuser@<vm>:kovex-load-db
ssh -o BatchMode=yes azureuser@<vm> 'chmod +x kovex-load-db/*.sh && kovex-load-db/up.sh'
```

It installs Docker if missing, creates the `kovex-load` network, writes `~/kovex-load/.env` (generated credentials, mode 600, never committed), starts the MySQL container, waits until it is healthy and loads `schema.sql` and `seed.sql` only into an empty `users` table.

`db/reset.sh` truncates `users` and loads the 10,000 seeded rows again. Run it after any run that writes.

## What is pinned

| Item | Value |
|---|---|
| Image | `mysql:8.4` |
| CPU | `--cpuset-cpus=1` (the framework containers use CPU 0) |
| Memory | `--memory=384m` |
| InnoDB buffer pool | `256M` |
| Performance schema | off |
| Network | `kovex-load`; servers reach the database as `mysql:3306` |
| Seed | 10,000 rows: `user-<n>`, `user-<n>@example.test`, `n` from 1 to 10000 |
