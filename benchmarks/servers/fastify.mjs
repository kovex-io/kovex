import Fastify from 'fastify'

const CREATED = 201
const app = Fastify({ logger: false })
app.get('/users/:id', async (request) => ({ id: request.params.id }))
app.post('/users', async (request, reply) => reply.code(CREATED).send({ id: '1', ...request.body }))
await app.listen({ port: Number(process.env.PORT ?? 0), host: '127.0.0.1' })
console.log(JSON.stringify({ msg: 'listening', port: app.server.address().port }))
