import { Kovex } from '@kovex/core'
import { Health } from '@kovex/core/health'

// The generated server file starts this app; the entry only describes it.
const app = new Kovex()
app.install(Health)
app.get('/hello', () => ({ message: 'hello from Kovex in a container' }))

export default app
