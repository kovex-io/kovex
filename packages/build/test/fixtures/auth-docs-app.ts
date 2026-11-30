import { Kovex, createLogger, route } from '../../../core/src/index.ts'
import { Auth, createApiKeyStrategy } from '../../../core/src/plugins/auth/index.ts'
import { Docs } from '../../../core/src/plugins/docs/index.ts'

export const AUTH_DOCS_INFO = { title: 'Auth Docs Fixture', version: '1.0.0' }

const app = new Kovex({ handleSignals: false, logger: createLogger({ level: 'silent' }) })

app.install(Auth, { strategies: [createApiKeyStrategy(new Map())] })
app.install(Docs, { info: AUTH_DOCS_INFO, enabled: true })
app.get('/me', route({ auth: true }), () => ({ ok: true }))
app.get('/open', () => ({ ok: true }))

class OrderNotFound extends Error {}
app.get('/orders/:id', route({ errors: [{ status: 404, when: OrderNotFound, description: 'No such order' }] }), () => ({ ok: true }))

export default app
