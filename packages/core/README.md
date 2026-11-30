# @kovex/core

The Kovex framework: the application, routing, the request pipeline, plugins and the HTTP transport. Kovex is a backend framework for Node that is pleasant to develop with, fast and light.

Node 22.18 or newer is required.

```sh
pnpm add @kovex/core
```

```ts
import { Kovex, HttpError } from '@kovex/core'

const app = new Kovex()

app.get('/hello', () => ({ message: 'hello from Kovex' }))
app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
app.get('/fail', () => { throw new HttpError(409, 'conflict example') })

const { port } = await app.listen(3000)
app.log.info('listening', { port })
```

Returned values become JSON replies. Errors become `application/problem+json`.

A route may declare what it sends. The declaration types the handler, and by default the app answers 500 for any reply that differs from it:

```ts
import { Empty, route, t } from '@kovex/core'

const User = t.Object({ id: t.String() })
const getUser = route({ params: t.Object({ id: t.String() }), response: { 200: User } })
const deleteUser = route({ response: { 204: Empty } })

app.get('/users/:id', getUser, (ctx) => ({ id: ctx.params.id }))
app.delete('/users/:id', deleteUser, () => undefined)
```

`new Kovex({ responses: 'strip' })` removes undeclared properties instead, and `'off'` sends every reply as it is.

The command line (`kovex dev`, `kovex build`) is in [`@kovex/build`](https://www.npmjs.com/package/@kovex/build).

Documentation, plugins and deployment notes: <https://github.com/kovex-io/kovex#readme>

## License

[MIT](LICENSE)
