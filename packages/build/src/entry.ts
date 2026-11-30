import { DEFAULT_PORT, MAX_PORT, MIN_PORT, PORT_PATTERN } from './port.ts'

const FAILURE_EXIT_CODE = 1

// The generated file is the server's entry, so it reads the environment itself. PORT follows the command line's
// rule; a value that is not a port ends the process with a message instead of listening somewhere unexpected.
const PORT_LINES = `const portText = process.env.PORT ?? ${JSON.stringify(String(DEFAULT_PORT))}
const port = ${PORT_PATTERN}.test(portText) ? Number(portText) : Number.NaN
if (!Number.isInteger(port) || port < ${MIN_PORT} || port > ${MAX_PORT}) {
  process.stderr.write(\`Invalid PORT: \${JSON.stringify(portText)}\\n\`)
  process.exit(${FAILURE_EXIT_CODE})
}`

/** The source of a server entry that imports the app, applies its artifacts strictly and listens on PORT and HOST. */
export function generateEntry(options: { appModule: string; artifactsModule?: string }): string {
  const { appModule, artifactsModule } = options
  const artifactsImport = artifactsModule
    ? `import artifacts from ${JSON.stringify(artifactsModule)}
app.useArtifacts(artifacts, { strict: true })
`
    : ''

  return `import app from ${JSON.stringify(appModule)}
${artifactsImport}${PORT_LINES}
const host = process.env.HOST

const addr = await app.listen(port, host)
app.log.info('listening', { port: addr.port })
`
}
