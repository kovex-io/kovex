// Run with: node --import tsx examples/validation/main.ts   (decorators need a transform step)
import {
  Kovex, Controller, Get, Post, route, t, HttpStatus, type Ctx
} from '../../packages/core/src/index.ts'
import { ContentNegotiation } from '../../packages/core/src/plugins/content-negotiation/index.ts'
import { Validation } from '../../packages/core/src/plugins/validation/index.ts'

const CreateUser = t.Object({ name: t.String({ minLength: 1 }), email: t.String({ format: 'email' }) })
const createUser = route({ summary: 'Create a new user', body: CreateUser })
const getUser = route({ summary: 'Get user by ID', params: t.Object({ id: t.Integer({ minimum: 1 }) }) })

@Controller('/users')
class UserController {
  @Get('/:id', getUser)
  async get(ctx: Ctx<typeof getUser>) {
    return { id: ctx.params.id, name: 'Alice' }
  }

  @Post('/', createUser)
  async create(ctx: Ctx<typeof createUser>) {
    return ctx.reply(HttpStatus.Created, { status: 'created', user: ctx.body })
  }
}

const app = new Kovex()
app.install(ContentNegotiation)
app.install(Validation, { unknownKeys: 'reject', coerce: true })
app.controllers([UserController])

const { port } = await app.listen(Number(process.env.PORT ?? 3000))
app.log.info('listening', { port })
