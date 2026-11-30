
import {
  Kovex, Controller, Get, Post, route, t, HttpStatus, type Ctx
} from '../../packages/core/src/index.ts'
import { ContentNegotiation } from '../../packages/core/src/plugins/content-negotiation/index.ts'
import { Validation } from '../../packages/core/src/plugins/validation/index.ts'
import { Docs } from '../../packages/core/src/plugins/docs/index.ts'

const CreateUser = t.Object({ name: t.String({ minLength: 1 }), email: t.String({ format: 'email' }) })
const createUser = route({ summary: 'Create a new user', body: CreateUser })
const getUser = route({ summary: 'Get user by ID', params: t.Object({ id: t.Integer({ minimum: 1 }) }) })

@Controller('/users')
class UserController {
  @Get('/:id', getUser)
  async get(ctx: Ctx<typeof getUser>) {
    return { id: ctx.params.id, name: 'Bob' }
  }

  @Post('/', createUser)
  async create(ctx: Ctx<typeof createUser>) {
    return ctx.reply(HttpStatus.Created, { status: 'created', user: ctx.body })
  }

  @Get('/:id/operation', getUser)
  async operation(ctx: Ctx<typeof getUser>) {
    return { operationId: ctx.route?.meta.operationId }
  }
}

const app = new Kovex()
app.install(ContentNegotiation)
app.install(Validation, { unknownKeys: 'reject', coerce: true })
app.install(Docs, { info: { title: 'AOT Example API', version: '1.0.0' } })
app.controllers([UserController])

export default app
