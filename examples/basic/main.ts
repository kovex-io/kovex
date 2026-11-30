import { Kovex, Empty, HttpError, HttpStatus, route, t, type ErrorEntry, type Plugin } from '../../packages/core/src/index.ts'

const requestTimer: Plugin = {
  name: 'request-timer',
  install(app) {
    app.intercept('monitoring', async (_ctx, next) => {
      const start = performance.now()
      const reply = await next()
      reply.headers['server-timing'] = `app;dur=${(performance.now() - start).toFixed(2)}`
      return reply
    })
  }
}

// A domain exception knows nothing about HTTP; the entry says which status and code it becomes.
class OrderNotFound extends Error {}
const orderNotFound: ErrorEntry = { status: HttpStatus.NotFound, when: OrderNotFound, code: 'ORDER_NOT_FOUND' }

// The response map is the route's contract: a plain return takes the one 2xx it declares, and Empty is a status with no body.
const Order = t.Object({ id: t.String() })
const placeOrder = route({ response: { [HttpStatus.Created]: Order } })
const cancelOrder = route({ response: { [HttpStatus.NoContent]: Empty } })

const app = new Kovex()
app.install(requestTimer)
app.get('/hello', () => ({ message: 'hello from Kovex' }))
app.get('/users/:id', (ctx) => ({ id: ctx.params.id, verbose: ctx.query.verbose === '1' }))
app.get('/fail', () => { throw new HttpError(409, 'conflict example') })
app.get('/orders/:id', route({ errors: [orderNotFound] }), (ctx) => { throw new OrderNotFound(`order ${ctx.params.id} not found`) })
app.post('/orders', placeOrder, () => ({ id: 'order-1' }))
app.delete('/orders/:id', cancelOrder, () => undefined)

const { port } = await app.listen(Number(process.env.PORT ?? 3000))
app.log.info('listening', { port })
