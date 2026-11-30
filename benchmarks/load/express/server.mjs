import express from 'express'
import mysql from 'mysql2/promise'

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

const app = express()
app.disable('x-powered-by')
app.use(express.json())
app.get('/users/:id', (request, response) => response.json({ id: request.params.id }))
app.get('/db/users/:id', async (request, response, next) => {
  try {
    const [rows] = await pool.query('SELECT id, name, email FROM users WHERE id = ?', [request.params.id])
    if (rows.length === 0) return response.status(NOT_FOUND).json({ error: 'not found' })
    response.json(rows[0])
  } catch (error) {
    next(error)
  }
})
app.post('/db/users', async (request, response, next) => {
  try {
    const { name, email } = request.body
    if (typeof name !== 'string' || typeof email !== 'string') return response.status(BAD_REQUEST).json({ error: 'invalid body' })
    const [result] = await pool.query('INSERT INTO users (name, email) VALUES (?, ?)', [name, email])
    response.status(CREATED).json({ id: result.insertId, name, email })
  } catch (error) {
    next(error)
  }
})
app.use(express.static('public'))
app.listen(PORT, '0.0.0.0')
