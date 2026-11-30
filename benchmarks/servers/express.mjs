import express from 'express'

const CREATED = 201
const app = express()
app.use(express.json())
app.get('/users/:id', (request, response) => response.status(200).json({ id: request.params.id }))
app.post('/users', (request, response) => response.status(CREATED).json({ id: '1', ...request.body }))
const server = app.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => {
  console.log(JSON.stringify({ msg: 'listening', port: server.address().port }))
})
