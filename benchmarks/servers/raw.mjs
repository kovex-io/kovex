import http from 'node:http'

const JSON_HEADERS = { 'content-type': 'application/json' }
const CREATED = 201

const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0]
  if (req.method === 'GET' && path.startsWith('/users/')) {
    res.writeHead(200, JSON_HEADERS)
    res.end(JSON.stringify({ id: path.slice('/users/'.length) }))
    return
  }
  if (req.method === 'POST' && path === '/users') {
    const chunks = []
    req.on('data', (chunk) => chunks.push(chunk))
    req.on('end', () => {
      const input = JSON.parse(Buffer.concat(chunks).toString())
      res.writeHead(CREATED, JSON_HEADERS)
      res.end(JSON.stringify({ id: '1', ...input }))
    })
    return
  }
  res.writeHead(404)
  res.end()
})

server.listen(Number(process.env.PORT ?? 0), '127.0.0.1', () => {
  console.log(JSON.stringify({ msg: 'listening', port: server.address().port }))
})
