import { test, describe, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isProjectFileUrl } from '../src/dev/loader.ts'

const REPO_ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const RUNNER = fileURLToPath(new URL('./helpers/dev-loader-runner.mjs', import.meta.url))
const CORE_INDEX_URL = new URL('../../core/src/index.ts', import.meta.url).href
const PASS_THROUGH_LOADER = fileURLToPath(new URL('./helpers/register-pass-through-loader.mjs', import.meta.url))
const DEREGISTER_ENV = 'KOVEX_DEREGISTER'
const UNFINISHED_HOOK_ENV = 'KOVEX_UNFINISHED_HOOK_SUFFIX'
const DONE_PREFIX = 'DONE'
const LOADED_PREFIX = 'LOADED'
const POLL_MS = 10
const RELOAD_TIMEOUT_MS = 15000
const FIRST_GENERATION = 1
const SECOND_GENERATION = 2
const CJS_PACKAGE = 'cjs-os-user'
const CJS_GREETING = 'from-commonjs-'
const CJS_JSON_PACKAGE = 'cjs-requires-json'
const CJS_JSON_SUM = 42
const ESM_PACKAGE = 'esm-unfinished'
const ESM_ENTRY_FILE = 'index.mjs'
const MISSING_SHORT_CIRCUIT = /shortCircuit/

// Children left alive by a failed assertion would hold the test process open.
const liveChildren = new Set<ChildProcessWithoutNullStreams>()

afterEach(() => {
  for (const child of liveChildren) child.kill()
  liveChildren.clear()
})

interface SessionOptions {
  deregister?: boolean
  asyncLoader?: boolean
  unfinishedHookSuffix?: string
}

class LoaderSession {
  readonly #child: ChildProcessWithoutNullStreams
  #output = ''

  constructor(root: string, entry: string, options: SessionOptions = {}) {
    const preloads = options.asyncLoader ? ['--import', PASS_THROUGH_LOADER] : []
    this.#child = spawn(process.execPath, ['--import', 'tsx', ...preloads, RUNNER, root, pathToFileURL(entry).href], {
      cwd: REPO_ROOT,
      env: { ...process.env, [DEREGISTER_ENV]: options.deregister ? '1' : '0', [UNFINISHED_HOOK_ENV]: options.unfinishedHookSuffix ?? '' },
      stdio: ['pipe', 'pipe', 'pipe']
    })
    liveChildren.add(this.#child)
    this.#child.on('exit', () => liveChildren.delete(this.#child))
    this.#child.stdout.on('data', (chunk: Buffer) => { this.#output += chunk.toString() })
    this.#child.stderr.on('data', (chunk: Buffer) => { this.#output += chunk.toString() })
  }

  async reload(generation: number): Promise<string> {
    const start = this.#output.length
    this.#child.stdin.write(`${generation}\n`)
    await this.#waitFor(`${DONE_PREFIX} ${generation}`, start)
    return this.#output.slice(start)
  }

  async hasLoaded(path: string): Promise<boolean> {
    const question = `${LOADED_PREFIX} ${path}`
    const start = this.#output.length
    this.#child.stdin.write(`${question}\n`)
    await this.#waitFor(`${question} `, start)
    return this.#output.slice(start).includes(`${question} true`)
  }

  async close(): Promise<void> {
    this.#child.stdin.end()
    await new Promise<void>((resolve) => this.#child.on('exit', () => resolve()))
  }

  async #waitFor(marker: string, from: number): Promise<void> {
    const deadline = Date.now() + RELOAD_TIMEOUT_MS
    while (!this.#output.includes(marker, from)) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for "${marker}". output: ${this.#output}`)
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
    }
  }
}

async function withFixture(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'kovex-loader-'))
  try {
    await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

describe('isProjectFileUrl', () => {
  test('a url under /a/app is not treated as under /a/app2', () => {
    assert.equal(isProjectFileUrl(pathToFileURL('/a/app/x.ts').href, '/a/app'), true)
    assert.equal(isProjectFileUrl(pathToFileURL('/a/app2/x.ts').href, '/a/app'), false)
  })

  test('node_modules urls are not project files', () => {
    assert.equal(isProjectFileUrl(pathToFileURL('/a/app/node_modules/pkg/index.js').href, '/a/app'), false)
  })

  test('builtin and non-file urls are not project files', () => {
    assert.equal(isProjectFileUrl('node:fs', '/a/app'), false)
  })
})

describe('DevLoader in one process', () => {
  test('a reload re-evaluates an edited file and the unchanged module that imports it', async () => {
    await withFixture(async (dir) => {
      await writeFile(join(dir, 'leaf.ts'), `export const leaf: string = 'v1'\n`)
      await writeFile(join(dir, 'mid.ts'), `import { leaf } from './leaf.ts'\nexport const value = leaf\n`)
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import { value } from './mid.ts'\nconsole.log('OUT', value)\n`)

      const session = new LoaderSession(dir, entry)
      assert.match(await session.reload(FIRST_GENERATION), /OUT v1/)

      await writeFile(join(dir, 'leaf.ts'), `export const leaf: string = 'v2'\n`)
      assert.match(await session.reload(SECOND_GENERATION), /OUT v2/)
      await session.close()
    })
  })

  test('a reload re-evaluates a module that was not edited', async () => {
    await withFixture(async (dir) => {
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `globalThis.evaluations = (globalThis.evaluations ?? 0) + 1\nconsole.log('EVAL', globalThis.evaluations)\n`)

      const session = new LoaderSession(dir, entry)
      assert.match(await session.reload(FIRST_GENERATION), /EVAL 1/)
      assert.match(await session.reload(SECOND_GENERATION), /EVAL 2/)
      await session.close()
    })
  })

  test('a decorated controller edit is visible after a reload', async () => {
    await withFixture(async (dir) => {
      const controller = join(dir, 'controller.ts')
      const controllerSource = (reply: string) => `import { Controller, Get } from '${CORE_INDEX_URL}'

@Controller('/hello')
export class HelloController {
  @Get('/')
  greet() {
    return '${reply}'
  }
}
`
      await writeFile(controller, controllerSource('v1'))
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import { HelloController } from './controller.ts'\nconsole.log('OUT', new HelloController().greet())\n`)

      const session = new LoaderSession(dir, entry)
      assert.match(await session.reload(FIRST_GENERATION), /OUT v1/)

      await writeFile(controller, controllerSource('v2'))
      assert.match(await session.reload(SECOND_GENERATION), /OUT v2/)
      await session.close()
    })
  })

  test('a syntax error names the file and line', async () => {
    await withFixture(async (dir) => {
      await writeFile(join(dir, 'bad.ts'), `export const x = \n`)
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import './bad.ts'\n`)

      const session = new LoaderSession(dir, entry)
      assert.match(await session.reload(FIRST_GENERATION), /bad\.ts:\d+/)
      await session.close()
    })
  })

  test('the loader versions project modules by generation', async () => {
    await withFixture(async (dir) => {
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `console.log('URL', import.meta.url)\n`)

      const session = new LoaderSession(dir, entry)
      assert.match(await session.reload(FIRST_GENERATION), /kovex=1/)
      await session.close()
    })
  })

  test('a CommonJS package imported while another async module loader is registered loads', async () => {
    await withFixture(async (dir) => {
      const packageDir = join(dir, 'node_modules', CJS_PACKAGE)
      await mkdir(packageDir, { recursive: true })
      await writeFile(join(packageDir, 'package.json'), JSON.stringify({ name: CJS_PACKAGE, main: 'index.js' }))
      await writeFile(join(packageDir, 'index.js'), `const { EOL } = require('node:os')\nmodule.exports = { greeting: '${CJS_GREETING}' + EOL.length }\n`)
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import pkg from '${CJS_PACKAGE}'\nconsole.log('OUT', pkg.greeting)\n`)

      const session = new LoaderSession(dir, entry, { asyncLoader: true })
      const output = await session.reload(FIRST_GENERATION)
      assert.match(output, new RegExp(`OUT ${CJS_GREETING}\\d`), output)
      await session.close()
    })
  })

  test('a CommonJS package that requires a relative file and a JSON file loads under tsx and the dev loader', async () => {
    await withFixture(async (dir) => {
      const packageDir = join(dir, 'node_modules', CJS_JSON_PACKAGE)
      await mkdir(join(packageDir, 'lib'), { recursive: true })
      await writeFile(join(packageDir, 'package.json'), JSON.stringify({ name: CJS_JSON_PACKAGE, main: 'index.js' }))
      await writeFile(join(packageDir, 'index.js'), `const lib = require('./lib/inner.js')\nconst data = require('./lib/data.json')\nmodule.exports = { sum: lib.value + data.n }\n`)
      await writeFile(join(packageDir, 'lib', 'inner.js'), 'module.exports = { value: 40 }\n')
      await writeFile(join(packageDir, 'lib', 'data.json'), '{"n":2}')
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import pkg from '${CJS_JSON_PACKAGE}'\nconsole.log('OUT', pkg.sum)\n`)

      const session = new LoaderSession(dir, entry)
      const output = await session.reload(FIRST_GENERATION)
      assert.match(output, new RegExp(`OUT ${CJS_JSON_SUM}`), output)
      await session.close()
    })
  })

  test('an ES module an earlier hook answers without shortCircuit surfaces Node\'s error, not a CommonJS syntax error', async () => {
    await withFixture(async (dir) => {
      const packageDir = join(dir, 'node_modules', ESM_PACKAGE)
      await mkdir(packageDir, { recursive: true })
      await writeFile(join(packageDir, 'package.json'), JSON.stringify({ name: ESM_PACKAGE, type: 'module', exports: `./${ESM_ENTRY_FILE}` }))
      await writeFile(join(packageDir, ESM_ENTRY_FILE), 'export default 1\n')
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import '${ESM_PACKAGE}'\n`)

      const session = new LoaderSession(dir, entry, { asyncLoader: true, unfinishedHookSuffix: ESM_ENTRY_FILE })
      const output = await session.reload(FIRST_GENERATION)
      assert.match(output, MISSING_SHORT_CIRCUIT, output)
      assert.doesNotMatch(output, /SyntaxError/, output)
      await session.close()
    })
  })

  test('deregister restores plain resolution', async () => {
    await withFixture(async (dir) => {
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `console.log('URL', import.meta.url)\n`)

      const session = new LoaderSession(dir, entry, { deregister: true })
      const output = await session.reload(FIRST_GENERATION)
      assert.doesNotMatch(output, /kovex=/)
      await session.close()
    })
  })
})

describe('DevLoader.hasLoaded', () => {
  test('hasLoaded is true for an imported project file and false for a file only written', async () => {
    await withFixture(async (dir) => {
      const root = await realpath(dir)
      await writeFile(join(dir, 'leaf.ts'), `export const leaf: string = 'v1'\n`)
      await writeFile(join(dir, 'data.json'), '{}\n')
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import './leaf.ts'\n`)

      const session = new LoaderSession(dir, entry)
      await session.reload(FIRST_GENERATION)
      assert.equal(await session.hasLoaded(join(root, 'leaf.ts')), true)
      assert.equal(await session.hasLoaded(join(root, 'entry.ts')), true)
      assert.equal(await session.hasLoaded(join(root, 'data.json')), false)
      await session.close()
    })
  })

  test('a file that an import named and did not find counts as loaded, so creating it reloads', async () => {
    await withFixture(async (dir) => {
      const root = await realpath(dir)
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import './missing.ts'\n`)

      const session = new LoaderSession(dir, entry)
      await session.reload(FIRST_GENERATION)
      assert.equal(await session.hasLoaded(join(root, 'missing.ts')), true)
      assert.equal(await session.hasLoaded(join(root, 'other.ts')), false)
      await session.close()
    })
  })

  test('a file with a syntax error counts as loaded, so fixing it reloads', async () => {
    await withFixture(async (dir) => {
      const root = await realpath(dir)
      await writeFile(join(dir, 'bad.ts'), `export const x = \n`)
      const entry = join(dir, 'entry.ts')
      await writeFile(entry, `import './bad.ts'\n`)

      const session = new LoaderSession(dir, entry)
      await session.reload(FIRST_GENERATION)
      assert.equal(await session.hasLoaded(join(root, 'bad.ts')), true)
      await session.close()
    })
  })
})
