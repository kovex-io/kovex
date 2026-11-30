import Fastify from 'fastify'
import fastifyStatic from '@fastify/static'
import mysql from 'mysql2/promise'
import { resolve } from 'node:path'

const PORT = Number(process.env.PORT ?? 3000)
const CREATED = 201
const BAD_REQUEST = 400
const NOT_FOUND = 404
const POOL_SIZE = 10

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST ?? 'mysql',
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  connectionLimit: POOL_SIZE
})

const app = Fastify({ logger: false })
await app.register(fastifyStatic, { root: resolve('public') })
app.get('/users/:id', async (request) => ({ id: request.params.id }))
app.get('/db/users/:id', async (request, reply) => {
  const [rows] = await pool.query('SELECT id, name, email FROM users WHERE id = ?', [request.params.id])
  if (rows.length === 0) return reply.code(NOT_FOUND).send({ error: 'not found' })
  return rows[0]
})
app.post('/db/users', async (request, reply) => {
  const { name, email } = request.body ?? {}
  if (typeof name !== 'string' || typeof email !== 'string') return reply.code(BAD_REQUEST).send({ error: 'invalid body' })
  const [result] = await pool.query('INSERT INTO users (name, email) VALUES (?, ?)', [name, email])
  return reply.code(CREATED).send({ id: result.insertId, name, email })
})
await app.listen({ port: PORT, host: '0.0.0.0' })
