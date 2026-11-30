// The routes of kovex.mjs, each declaring its response. KOVEX_RESPONSES picks what the app does with the declaration.
import { Kovex, HttpStatus, route, t } from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'

const UserId = t.Object({ id: t.String() })
const User = t.Object({ id: t.String(), name: t.String(), email: t.String() })

const app = new Kovex({ banner: false, handleSignals: false, logRequests: false, responses: process.env.KOVEX_RESPONSES })
app.install(ContentNegotiation)
app.get('/users/:id', route({ response: { [HttpStatus.OK]: UserId } }), (ctx) => ({ id: ctx.params.id }))
app.post('/users', route({ response: { [HttpStatus.Created]: User } }), (ctx) => ctx.reply(HttpStatus.Created, { id: '1', ...ctx.body }))
const { port } = await app.listen(Number(process.env.PORT ?? 0), '127.0.0.1')
app.log.info('listening', { port })
