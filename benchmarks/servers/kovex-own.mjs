// The app of kovex.mjs on the own HTTP server (KovexHttpServer) in place of the default Node transport.
import { Kovex, HttpStatus } from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'
import { KovexHttpServer } from '@kovex/core/server'

const app = new Kovex({
  banner: false, handleSignals: false, logRequests: false,
  transport: (handler) => new KovexHttpServer({ handler })
})
app.install(ContentNegotiation)
app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
app.post('/users', (ctx) => ctx.reply(HttpStatus.Created, { id: '1', ...ctx.body }))
const { port } = await app.listen(Number(process.env.PORT ?? 0), '127.0.0.1')
app.log.info('listening', { port })
