import app from './kovex-app.mjs'

const { port } = await app.listen(Number(process.env.PORT ?? 0), '127.0.0.1')
app.log.info('listening', { port })
