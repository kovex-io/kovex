import http from 'node:http'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import mysql from 'mysql2/promise'

const PORT = Number(process.env.PORT ?? 3000)
const ASSET_ROOT = 'public'
const JSON_HEADERS = { 'content-type': 'application/json' }
const OK = 200
const CREATED = 201
const BAD_REQUEST = 400
const NOT_FOUND = 404
const SERVER_ERROR = 500
const SMALL_ASSET = '/assets/app.js'
const BIG_ASSET = '/assets/big.bin'
const POOL_SIZE = 10

const pool = mysql.createPool({
  host: process.env.MYSQL_HOST ?? 'mysql',
  user: process.env.MYSQL_USER,
  password: process.env.MYSQL_PASSWORD,
  database: process.env.MYSQL_DATABASE,
  connectionLimit: POOL_SIZE
})

const sendJson = (res, status, body) => {
  res.writeHead(status, JSON_HEADERS)
  res.end(JSON.stringify(body))
}

const readBody = async (req) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString())
}

const handleUserRead = async (res, id) => {
  const [rows] = await pool.query('SELECT id, name, email FROM users WHERE id = ?', [id])
  if (rows.length === 0) return sendJson(res, NOT_FOUND, { error: 'not found' })
  sendJson(res, OK, rows[0])
}

const handleUserCreate = async (req, res) => {
  const { name, email } = await readBody(req)
  if (typeof name !== 'string' || typeof email !== 'string') return sendJson(res, BAD_REQUEST, { error: 'invalid body' })
  const [result] = await pool.query('INSERT INTO users (name, email) VALUES (?, ?)', [name, email])
  sendJson(res, CREATED, { id: result.insertId, name, email })
}

const handleSmallAsset = async (res) => {
  const content = await readFile(`${ASSET_ROOT}${SMALL_ASSET}`)
  res.writeHead(OK, { 'content-type': 'text/javascript; charset=utf-8', 'content-length': content.length })
  res.end(content)
}

const handleBigAsset = (res) => {
  res.writeHead(OK, { 'content-type': 'application/octet-stream' })
  createReadStream(`${ASSET_ROOT}${BIG_ASSET}`).pipe(res)
}

const route = async (req, res) => {
  const path = req.url.split('?')[0]
  if (req.method === 'GET' && path.startsWith('/users/')) return sendJson(res, OK, { id: path.slice('/users/'.length) })
  if (req.method === 'GET' && path.startsWith('/db/users/')) return handleUserRead(res, path.slice('/db/users/'.length))
  if (req.method === 'POST' && path === '/db/users') return handleUserCreate(req, res)
  if (req.method === 'GET' && path === SMALL_ASSET) return handleSmallAsset(res)
  if (req.method === 'GET' && path === BIG_ASSET) return handleBigAsset(res)
  res.writeHead(NOT_FOUND)
  res.end()
}

http.createServer((req, res) => {
  route(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(SERVER_ERROR)
    res.end()
  })
}).listen(PORT, '0.0.0.0')
