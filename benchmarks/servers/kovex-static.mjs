// Kovex with Static serving the fingerprinted script of examples/web/public: a stat, a small read and the cache headers per request.
import { fileURLToPath } from 'node:url'
import { Kovex } from '@kovex/core'
import { Static } from '@kovex/core/static'

const PUBLIC_DIRECTORY = fileURLToPath(new URL('../../examples/web/public', import.meta.url))

const app = new Kovex({ banner: false, handleSignals: false, logRequests: false })
app.install(Static, { root: PUBLIC_DIRECTORY })
const { port } = await app.listen(Number(process.env.PORT ?? 0), '127.0.0.1')
app.log.info('listening', { port })
