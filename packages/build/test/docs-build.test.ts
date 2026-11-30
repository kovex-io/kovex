import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildOpenApiDocument, type OpenApiDocument } from '@kovex/core'
import authApp, { AUTH_DOCS_INFO } from './fixtures/auth-docs-app.ts'
import { runServer } from './helpers/run-server.ts'
import { jsonOf, record } from '../../../test-support/values.ts'

const __dirname = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = join(__dirname, '..', '..', '..')
const CLI = join(REPO_ROOT, 'packages', 'build', 'src', 'cli.ts')
const examplePath = join(REPO_ROOT, 'examples', 'aot', 'app.ts')
const DOCS_VARIABLE = 'KOVEX_DOCS'
const DOCUMENT_EXPORT = 'export const openapi ='
const DOCUMENT_PATH = '/users/{id}'
const OPENAPI_EXPORT = /^export const openapi = (.+)$/m
// The fixture has no project of its own; the repository typecheck already covers it.
const AUTH_FIXTURE_BUILD = [join(__dirname, 'fixtures', 'auth-docs-app.ts'), '--no-typecheck']

// A build runs in its own process, so the docs decision is made fresh from the environment each time.
function buildInChild(outDir: string, docs: string | undefined, entryArgs: readonly string[] = [examplePath]): void {
  const env: NodeJS.ProcessEnv = { ...process.env }
  if (docs === undefined) delete env[DOCS_VARIABLE]
  else env[DOCS_VARIABLE] = docs
  execFileSync(process.execPath, [CLI, 'build', ...entryArgs, '--out', outDir], { env, cwd: REPO_ROOT, stdio: 'pipe' })
}

describe('Docs build embedding', () => {
  let root: string

  before(() => {
    root = mkdtempSync(join(tmpdir(), 'kovex-docs-build-'))
  })

  after(() => {
    rmSync(root, { recursive: true, force: true })
  })

  test('a docs-off build carries no OpenAPI document in artifacts or in the bundle', () => {
    const outDir = join(root, 'off')
    buildInChild(outDir, undefined)
    const artifacts = readFileSync(join(outDir, 'artifacts.mjs'), 'utf8')
    const bundle = readFileSync(join(outDir, 'server.mjs'), 'utf8')
    assert.equal(artifacts.includes(DOCUMENT_EXPORT), false)
    assert.equal(bundle.includes(DOCUMENT_PATH), false)
  })

  test('a build with KOVEX_DOCS=on embeds the OpenAPI document', () => {
    const outDir = join(root, 'on')
    buildInChild(outDir, 'on')
    assert.ok(existsSync(join(outDir, 'artifacts.mjs')))
    assert.ok(readFileSync(join(outDir, 'artifacts.mjs'), 'utf8').includes(DOCUMENT_EXPORT))
  })

  test('a docs-off bundle started with KOVEX_DOCS=on serves /openapi.json built from its routes', async () => {
    const outDir = join(root, 'serve')
    buildInChild(outDir, undefined)
    const { url, stop } = await runServer(join(outDir, 'server.mjs'), [], { KOVEX_DOCS: 'on' })
    try {
      const res = await fetch(`${url}/openapi.json`)
      assert.equal(res.status, 200)
      const spec = await jsonOf(res)
      assert.equal(record(spec.info).title, 'AOT Example API')
    } finally {
      await stop()
    }
  })

  test('a docs-off bundle answers 404 for /openapi.json when docs are not enabled at run time', async () => {
    const outDir = join(root, 'closed')
    buildInChild(outDir, undefined)
    const { url, stop } = await runServer(join(outDir, 'server.mjs'))
    try {
      const res = await fetch(`${url}/openapi.json`)
      assert.equal(res.status, 404)
    } finally {
      await stop()
    }
  })

  test('the compiled OpenAPI document equals the runtime one for an app with Auth', () => {
    const outDir = join(root, 'auth')
    buildInChild(outDir, 'on', AUTH_FIXTURE_BUILD)
    const embedded = OPENAPI_EXPORT.exec(readFileSync(join(outDir, 'artifacts.mjs'), 'utf8'))?.[1]
    assert.ok(embedded !== undefined, 'artifacts.mjs embeds the document')
    const compiled: OpenApiDocument = JSON.parse(embedded)
    const runtime = buildOpenApiDocument(authApp.routes(), AUTH_DOCS_INFO, { securitySchemes: authApp.securitySchemes(), errors: authApp.errorContract() })
    assert.deepEqual(runtime.paths['/me']?.get?.security, [{ 'api-key': [] }])
    assert.deepEqual(compiled, JSON.parse(JSON.stringify(runtime)))
    assert.equal(compiled.paths['/orders/{id}']?.get?.responses['404']?.description, 'No such order')
    assert.equal(compiled.paths['/me']?.get?.responses['401']?.description, 'Unauthorized')
  })
})
