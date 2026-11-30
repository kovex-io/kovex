import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import type { JsonValue } from '@kovex/core'

const run = promisify(execFile)

const APP_ROOT = resolve(import.meta.dirname, '..')
const PRISMA_BIN = join(APP_ROOT, 'node_modules', '.bin', 'prisma')
const TEMP_PREFIX = 'kovex-todo-test-'
const DATABASE_FILE = 'todos.db'
const PUBLIC_DIR = 'public'
const INDEX_FILE = 'index.html'
export const INDEX_MARKER = '<div id="root"></div>'

const JsonMessage = {
  notObject: 'expected a JSON object',
  notArray: 'expected a JSON array',
  notString: 'expected a JSON string'
} as const

/** A migrated SQLite file and a public folder in a fresh temporary directory, removed by `remove`. */
export class TestWorkspace {
  readonly databaseUrl: string
  readonly publicDir: string
  readonly #root: string

  private constructor(root: string) {
    this.#root = root
    this.databaseUrl = `file:${join(root, DATABASE_FILE)}`
    this.publicDir = join(root, PUBLIC_DIR)
  }

  static async create(): Promise<TestWorkspace> {
    const workspace = new TestWorkspace(await mkdtemp(join(tmpdir(), TEMP_PREFIX)))
    await mkdir(workspace.publicDir)
    await writeFile(join(workspace.publicDir, INDEX_FILE), `<!doctype html>${INDEX_MARKER}`)
    await run(PRISMA_BIN, ['migrate', 'deploy'], { cwd: APP_ROOT, env: { ...process.env, DATABASE_URL: workspace.databaseUrl } })
    return workspace
  }

  remove(): Promise<void> {
    return rm(this.#root, { recursive: true, force: true })
  }
}

// Array.isArray narrows to a mutable array, which leaves a readonly JsonValue[] in the other branch.
const isJsonArray = (value: JsonValue | undefined): value is readonly JsonValue[] => Array.isArray(value)

export function objectOf(value: JsonValue): { readonly [key: string]: JsonValue } {
  if (typeof value !== 'object' || value === null || isJsonArray(value)) throw new TypeError(JsonMessage.notObject)
  return value
}

export function arrayOf(value: JsonValue | undefined): readonly JsonValue[] {
  if (!isJsonArray(value)) throw new TypeError(JsonMessage.notArray)
  return value
}

export function stringOf(value: JsonValue | undefined): string {
  if (typeof value !== 'string') throw new TypeError(JsonMessage.notString)
  return value
}
