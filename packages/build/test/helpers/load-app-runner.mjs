// Child-process harness for the loadApp test: run under plain node, with no TypeScript loader given on the
// command line, so the only thing that can load the TypeScript entry is loadApp itself.
// Usage: node load-app-runner.mjs <entry>
import { loadApp } from '../../src/load-app.ts'

const ROUTES_PREFIX = 'ROUTES'

const [entry] = process.argv.slice(2)
const app = await loadApp(entry)
console.log(`${ROUTES_PREFIX} ${app.routes().length}`)
await app.close()
