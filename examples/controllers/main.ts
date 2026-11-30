// Run with: node --import tsx examples/controllers/main.ts   (decorators need a transform step)
import { Kovex, t, Controller, Get, Post, route, type Ctx, type Plugin } from '../../packages/core/src/index.ts'
import { Validation } from '../../packages/core/src/plugins/validation/index.ts'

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

const getUser = route({ summary: 'Get user by ID', params: t.Object({ id: t.String() }) })

@Controller('/users')
class UserController {
  @Get('/:id', getUser)
  async getUser(ctx: Ctx<typeof getUser>) {
    return { id: ctx.params.id, name: 'Alice' }
  }

  @Post('/', route({ summary: 'Create a new user' }))
  async createUser(ctx: Ctx) {
    return ctx.reply(201, { received: ctx.rawBody.toString() })
  }
}

const app = new Kovex()
app.install(requestTimer)
// A route that declares a schema needs the plugin that enforces it; listen() refuses to start without it.
app.install(Validation)
app.controllers([UserController])

const { port } = await app.listen(Number(process.env.PORT ?? 3000))
app.log.info('listening', { port, routes: app.routes().map((r) => `${r.method} ${r.pattern}`) })
