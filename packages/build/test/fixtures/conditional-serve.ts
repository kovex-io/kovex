// Run with: node --import tsx packages/build/test/fixtures/conditional-serve.ts
import app from './conditional-app.ts'

const port = Number(process.env.PORT ?? 3000)
const host = process.env.HOST

const addr = await app.listen(port, host)
app.log.info('listening', { port: addr.port })