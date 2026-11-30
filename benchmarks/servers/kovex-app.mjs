// The benchmark app, exported and not listening: `kovex build` refuses a module that listens (bench:cost builds this one), and kovex.mjs listens on it.
import { Kovex, HttpStatus } from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'

const app = new Kovex({ banner: false, handleSignals: false, logRequests: false })
app.install(ContentNegotiation)
app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
app.post('/users', (ctx) => ctx.reply(HttpStatus.Created, { id: '1', ...ctx.body }))
export default app
