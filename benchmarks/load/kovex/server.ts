import { Kovex, HttpStatus } from '@kovex/core'
import { ContentNegotiation } from '@kovex/core/content-negotiation'
import { Static } from '@kovex/core/static'
import mysql from 'mysql2/promise'
import type { ResultSetHeader, RowDataPacket } from 'mysql2/promise'

const POOL_SIZE = 10

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST ?? 'mysql',
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  connectionLimit: POOL_SIZE
})

interface NewUser {
  readonly name: string
  readonly email: string
}

const isNewUser = (body: unknown): body is NewUser =>
  typeof body === 'object' && body !== null && 'name' in body && 'email' in body && typeof body.name === 'string' && typeof body.email === 'string'

const app = new Kovex({ logRequests: false })
app.install(ContentNegotiation)
app.install(Static, { root: 'public' })
app.get('/users/:id', (ctx) => ({ id: ctx.params.id }))
app.get('/db/users/:id', async (ctx) => {
  const [rows] = await pool.query<RowDataPacket[]>('SELECT id, name, email FROM users WHERE id = ?', [ctx.params.id])
  return rows.length === 0 ? ctx.reply(HttpStatus.NotFound, { error: 'not found' }) : rows[0]
})
app.post('/db/users', async (ctx) => {
  if (!isNewUser(ctx.body)) return ctx.reply(HttpStatus.BadRequest, { error: 'invalid body' })
  const [result] = await pool.query<ResultSetHeader>('INSERT INTO users (name, email) VALUES (?, ?)', [ctx.body.name, ctx.body.email])
  return ctx.reply(HttpStatus.Created, { id: result.insertId, name: ctx.body.name, email: ctx.body.email })
})

export default app
