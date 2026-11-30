import { Kovex, createLogger } from '../../../core/src/index.ts'

const app = new Kovex({
  handleSignals: false,
  logger: createLogger({ level: 'silent' })
})

app.get('/hello', () => ({ message: 'Hello World' }))

await app.listen(0)

export default app