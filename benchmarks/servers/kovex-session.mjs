// The app of kovex.mjs with Session installed, and a valid session cookie sent on every request: one store read per request.
import { HttpHeader, Kovex } from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'
import { Session, sessionOf } from '@kovex/core/session'
import { inject } from '@kovex/core/testing'

const SECRET = 'a-benchmark-secret-of-at-least-32-bytes'
const START_PATH = '/start'
const ATTRIBUTE_SEPARATOR = ';'

const app = new Kovex({ banner: false, handleSignals: false, logRequests: false })
app.install(ContentNegotiation)
app.install(Session, { secrets: [SECRET] })
app.get(START_PATH, (ctx) => { sessionOf(ctx).set('user', 'bo'); return 'started' })
app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
const started = await inject(app, { path: START_PATH })
const cookie = String(started.headers[HttpHeader.SetCookie]).split(ATTRIBUTE_SEPARATOR)[0]
const { port } = await app.listen(Number(process.env.PORT ?? 0), '127.0.0.1')
app.log.info('listening', { port, headers: { [HttpHeader.Cookie]: cookie } })
