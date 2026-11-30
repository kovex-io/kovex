# @kovex/build

The `kovex` command line for [Kovex](https://github.com/kovex-io/kovex#readme): the developer loop and the build.

Node 22.18 or newer is required.

```sh
pnpm add @kovex/core
pnpm add -D @kovex/build
```

```sh
kovex dev   <entry> [--port 3000]       # hot reload, crash recovery, type errors beside the server
kovex build <entry> --out <dir>         # type-check, generate artifacts, bundle one file
```

The entry's default export is the app, and the entry does not call `app.listen()`: `kovex dev` and the built server do the listening.

`kovex build` imports your app, reads its routes and schemas, generates validators and writes one bundled file. It first typechecks the whole project with the `tsconfig.json` beside the nearest `package.json`, not only the files the entry reaches, and stops on any error. Narrow `include` in that tsconfig, or pass `--no-typecheck` to skip the check.

`kovex build` loads the entry with the same loader as `kovex dev`, which follows Node's own rules for TypeScript. A relative import names the file with its extension (`./users.ts`, not `./users` or `./users.js`), and tsconfig `paths` aliases and `.tsx` files are not loaded. Use a relative path instead of an alias.

`kovex dev` stops its server and its type checker on `SIGINT`, `SIGTERM` and `SIGHUP`, and kills a process that does not stop in time. Known limit: a `SIGKILL` sent to `kovex dev` or to its server process cannot be handled, so the type checker (`tsc --watch`) it started keeps running and must be stopped by hand.

Documentation: <https://github.com/kovex-io/kovex#readme>

## License

[MIT](LICENSE)
