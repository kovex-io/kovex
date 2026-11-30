// Installs the packed tarballs into an empty project, as a user would, then imports the framework and runs the CLI.
// It proves the published files work without the repository around them.
// Usage: node scripts/release/smoke-install.ts [directory holding the tarballs; packed fresh when omitted]
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { packageEntries } from './pack-contents.ts'
import { findTarball, packInto, PUBLISHED_PACKAGES, tarballDirectory } from './tarballs.ts'

const DIRECTORY_ARGUMENT = 2
const PROJECT_PREFIX = 'kovex-smoke-'
const PROJECT_MANIFEST = { name: 'kovex-smoke', private: true, type: 'module' }
const CORE_NAME = '@kovex/core'
const MANIFEST = 'package.json'
const ENTRIES_FILE = 'entries.mjs'
const BUNDLE = join('out', 'server.mjs')

const REQUEST_FILE = 'request.mjs'
const REQUEST_SCRIPT = `import { Kovex } from '@kovex/core'
const app = new Kovex({ handleSignals: false })
app.get('/hello', () => ({ message: 'hello' }))
const { port } = await app.listen(0, '127.0.0.1')
const reply = await fetch(\`http://127.0.0.1:\${port}/hello\`)
const body = await reply.json()
await app.close()
if (reply.status !== 200 || body.message !== 'hello') throw new Error(\`unexpected reply: \${reply.status} \${JSON.stringify(body)}\`)
`

const BUILD_ENTRY = `import { Kovex } from '@kovex/core'
const app = new Kovex()
app.get('/hello', () => ({ message: 'hello' }))
export default app
`

function tarballs(argument: string | undefined): string[] {
  const directory = tarballDirectory(argument)
  return PUBLISHED_PACKAGES.map((name) => (argument === undefined ? packInto(directory, name) : findTarball(directory, name)))
}

/** A script that imports every entry the installed `@kovex/core` declares, so a missing compiled file fails here. */
function entriesScript(project: string): string {
  const manifest = readFileSync(join(project, 'node_modules', CORE_NAME, MANIFEST), 'utf8')
  return packageEntries(manifest).map((entry) => `await import('${CORE_NAME}${entry.subpath.slice(1)}')\n`).join('')
}

function run(project: string, command: string, args: readonly string[]): void {
  execFileSync(command, args, { cwd: project, stdio: 'inherit' })
}

function main(): void {
  const project = mkdtempSync(join(tmpdir(), PROJECT_PREFIX))
  writeFileSync(join(project, 'package.json'), JSON.stringify(PROJECT_MANIFEST))
  writeFileSync(join(project, REQUEST_FILE), REQUEST_SCRIPT)
  writeFileSync(join(project, 'app.ts'), BUILD_ENTRY)
  run(project, 'npm', ['install', '--no-audit', '--no-fund', ...tarballs(process.argv[DIRECTORY_ARGUMENT])])
  run(project, process.execPath, [REQUEST_FILE])
  writeFileSync(join(project, ENTRIES_FILE), entriesScript(project))
  run(project, process.execPath, [ENTRIES_FILE])
  // The empty project has no TypeScript compiler, so the type-check step of the build is left out.
  run(project, join('node_modules', '.bin', 'kovex'), ['build', 'app.ts', '--out', 'out', '--no-typecheck'])
  if (!existsSync(join(project, BUNDLE))) throw new Error(`kovex build did not write ${BUNDLE} in ${project}`)
  console.log(`smoke test passed in ${project}`)
}

main()
