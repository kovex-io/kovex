# Browser app example

A single-page frontend with a cookie login, CSRF protection and an avatar upload, on Kovex.

```sh
pnpm kovex dev examples/web/app.ts     # http://127.0.0.1:3000
```

| Route | What it shows |
|---|---|
| `GET /` and any unknown page | `Static` serves `public/`; an unknown page that a browser asks for gets `index.html` (`spa`), and `/api` is not served `index.html`: a JSON or `*/*` client gets a problem+json 404, and a client that prefers `text/html` gets an empty 404 |
| `GET /assets/app-3f9a1c2b.js` | a fingerprinted file: cached for a year, with an `ETag` |
| `GET /api/csrf` | `{ token }`: the session's CSRF token, which the page sends back as `x-csrf-token` |
| `POST /api/login` | a urlencoded form with `name`; `logIn` starts a new session |
| `GET /api/me` | `auth: true` through the session strategy; 401 without a login |
| `POST /api/avatar` | a multipart upload of a PNG or JPEG up to 5 MiB; the file is kept in memory where a real app would call S3 |
| `POST /api/logout` | `logOut` ends the session |

Try it from a shell:

```sh
curl -c jar -s localhost:3000/api/csrf                       # {"token":"..."}
curl -b jar -c jar -s -X POST localhost:3000/api/login \
  -H 'x-csrf-token: <token>' -d 'name=ada'                   # {"name":"ada"}
curl -b jar -s localhost:3000/api/me                         # {"me":{"subject":"ada","claims":{}}}
```

The login after the first request needs the token because the cookie names a live session; a request with no session cookie needs none. Set `SESSION_SECRET` (32 bytes or more) outside development; the example falls back to a fixed development secret. The memory session store is per process, so a deployment with several instances needs a shared `SessionStore`.

`packages/core/test/web-example.test.ts` drives the same flow without a socket, with `inject` from `@kovex/core/testing`.
