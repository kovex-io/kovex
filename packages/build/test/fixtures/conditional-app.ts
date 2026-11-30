import { Kovex, route, t, type Ctx } from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'
import { Validation } from '@kovex/core/validation'

const app = new Kovex()
app.install(ContentNegotiation)
app.install(Validation, { unknownKeys: 'reject', coerce: true })

const CreateUser = t.Object({ name: t.String({ minLength: 1 }), email: t.String({ format: 'email' }) })

// Two ints in params
app.get('/users/:id/:page', route({
  params: t.Object({ id: t.Integer({ minimum: 1 }), page: t.Integer({ minimum: 1 }) })
}), (ctx) => {
  return { id: ctx.params.id, page: ctx.params.page }
})

// Shared sub-schema
const Address = t.Object({ city: t.String(), zip: t.String() })
app.get('/address/:id', route({
  params: t.Object({ id: t.Integer() }),
  query: t.Object({ address: Address })
}), (ctx) => {
  return { id: ctx.params.id, address: ctx.query }
})

// Nested optional
app.post('/nested', route({
  body: t.Object({
    user: t.Object({
      name: t.String(),
      profile: t.Optional(t.Object({ age: t.Integer() }))
    })
  })
}), (ctx) => {
  return ctx.body
})

// Enum
app.get('/status/:value', route({
  params: t.Object({ value: t.Enum(['active', 'inactive', 'pending'] as const) })
}), (ctx) => {
  return { value: ctx.params.value }
})

// Const
app.get('/const/:value', route({
  params: t.Object({ value: t.Literal('fixed') })
}), (ctx) => {
  return { value: ctx.params.value }
})

app.get('/users/:id', route({
  params: t.Object({ id: t.Integer({ minimum: 1 }) })
}), (ctx) => {
  return { id: ctx.params.id, name: 'Alice' }
})

const createUser = route({
  body: CreateUser
})

app.post('/users', createUser, (ctx: Ctx<typeof createUser>) => {
  return { id: 2, ...ctx.body }
})

if (process.env.KOVEX_EXTRA_ROUTE) {
  app.get('/extra/:id', route({
    params: t.Object({ id: t.Integer() })
  }), (ctx) => {
    return { id: ctx.params.id }
  })
}

export default app