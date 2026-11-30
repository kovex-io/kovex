import { registerHooks, type LoadFnOutput, type LoadHookContext, type LoadHookSync } from 'node:module'
import { readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transformSync } from 'esbuild'
import { describeEsbuildErrors } from '../esbuild-errors.ts'
import { GENERATION_QUERY_KEY, NODE_MODULES_DIR } from './constants.ts'

const FILE_PROTOCOL = 'file:'
const PARENT_DIR = '..'
const TYPESCRIPT_EXTENSION = '.ts'
const TRANSFORM_TARGET = 'es2022'
const ESM_FORMAT = 'module'
const COMMONJS_FORMAT = 'commonjs'
const JSON_FORMAT = 'json'
const INVALID_RETURN_PROPERTY_CODE = 'ERR_INVALID_RETURN_PROPERTY_VALUE'
const MISSING_CJS_SOURCE_MESSAGE_FRAGMENT = 'the "source" from the "load" hook'
const MISSING_SOURCE_FORMATS: ReadonlySet<string | null | undefined> = new Set([null, undefined, COMMONJS_FORMAT])
// A specifier that names a file directly, as opposed to a package name.
const FILE_SPECIFIER = /^(\.|\/|file:)/

export interface DevLoaderOptions {
  root: string
  generation: () => number
}

export interface DevLoader {
  // True for a project file the app asked this loader for. The path is absolute, in the root's real-path form.
  hasLoaded(path: string): boolean
  deregister(): void
}

// Segment-aware: "/a/app2/x.ts" is outside "/a/app", unlike a plain string prefix check.
export function isProjectFileUrl(url: string, root: string): boolean {
  const parsed = new URL(url)
  if (parsed.protocol !== FILE_PROTOCOL) return false
  const relativePath = relative(root, fileURLToPath(parsed))
  if (relativePath === '' || isAbsolute(relativePath)) return false
  if (relativePath === PARENT_DIR || relativePath.startsWith(PARENT_DIR + sep)) return false
  return !relativePath.split(sep).includes(NODE_MODULES_DIR)
}

function versionedUrl(url: string, generation: number): string {
  const versioned = new URL(url)
  versioned.searchParams.set(GENERATION_QUERY_KEY, String(generation))
  return versioned.toString()
}

function isTypeScriptFile(url: string, root: string): boolean {
  return isProjectFileUrl(url, root) && fileURLToPath(url).endsWith(TYPESCRIPT_EXTENSION)
}

// esbuild does not emit native type stripping, so decorators compile here; errors name file:line.
export function transformTypeScript(file: string, source: string): string {
  try {
    return transformSync(source, {
      loader: 'ts',
      format: 'esm',
      target: TRANSFORM_TARGET,
      sourcefile: file,
      sourcemap: 'inline'
    }).code
  } catch (error: unknown) {
    const described = describeEsbuildErrors(error)
    if (described === undefined) throw error
    throw new Error(described, { cause: error })
  }
}

function transformedModule(file: string): { format: typeof ESM_FORMAT; source: string; shortCircuit: true } {
  return { format: ESM_FORMAT, source: transformTypeScript(file, readFileSync(file, 'utf8')), shortCircuit: true }
}

type NextLoad = Parameters<LoadHookSync> extends [unknown, unknown, infer Next] ? Next : never

// Another module loader registered through module.register makes Node's default step answer a CommonJS file
// with no source, which the hook chain rejects. Only that error is answered here, by reading the file;
// every other error from the chain, such as an earlier hook's ES module without shortCircuit, passes unchanged.
function loadUntransformed(url: string, context: LoadHookContext, next: NextLoad): LoadFnOutput {
  try {
    const loaded = next(url, context)
    return isJsonTurnedIntoModule(url, context, loaded) ? { format: JSON_FORMAT, source: readFileSync(fileURLToPath(url)), shortCircuit: true } : loaded
  } catch (error: unknown) {
    if (!isMissingCommonJsSource(error, context) || !url.startsWith(FILE_PROTOCOL)) throw error
    return { format: COMMONJS_FORMAT, source: readFileSync(fileURLToPath(url)), shortCircuit: true }
  }
}

// A CommonJS file whose source this loader supplied is loaded by Node's own require, which asks for each JSON
// file with the json attribute and reads the result from the CommonJS cache. A module an earlier loader built
// from that JSON file is not in that cache, so the require fails; a JSON file asked for with the attribute is answered as JSON.
// Node 24 leaves importAttributes out of a require's context, although the type declares it.
function isJsonTurnedIntoModule(url: string, context: LoadHookContext, loaded: LoadFnOutput): boolean {
  return url.startsWith(FILE_PROTOCOL) && context.format === JSON_FORMAT && context.importAttributes?.type === JSON_FORMAT && loaded.format === ESM_FORMAT
}

function isMissingCommonJsSource(error: unknown, context: LoadHookContext): boolean {
  return (
    error instanceof Error &&
    Reflect.get(error, 'code') === INVALID_RETURN_PROPERTY_CODE &&
    error.message.includes(MISSING_CJS_SOURCE_MESSAGE_FRAGMENT) &&
    MISSING_SOURCE_FORMATS.has(context.format)
  )
}

// The project files the app asked for: the ones served, and the ones an import named and did not find, so that
// creating the missing file reloads like an edit does.
class RequestedFiles {
  readonly #root: string
  readonly #paths = new Set<string>()

  constructor(root: string) {
    this.#root = root
  }

  record(url: string): void {
    if (isProjectFileUrl(url, this.#root)) this.#paths.add(fileURLToPath(url))
  }

  recordMissing(specifier: string, parentUrl: string | undefined): void {
    if (!FILE_SPECIFIER.test(specifier) || !URL.canParse(specifier, parentUrl)) return
    this.record(new URL(specifier, parentUrl).href)
  }

  has(path: string): boolean {
    return this.#paths.has(path)
  }
}

export function installDevLoader(options: DevLoaderOptions): DevLoader {
  const { root, generation } = options
  // realpath: module URLs are resolved through symlinks (macOS /var is /private/var).
  const projectRoot = realpathSync(resolve(root))
  const requested = new RequestedFiles(projectRoot)

  const dispose = registerHooks({
    resolve(specifier, context, next) {
      const resolved = resolveOrRecord(requested, () => next(specifier, context), specifier, context.parentURL)
      if (!isProjectFileUrl(resolved.url, projectRoot)) return resolved
      return { ...resolved, url: versionedUrl(resolved.url, generation()) }
    },
    load(url, context, next) {
      requested.record(url)
      return isTypeScriptFile(url, projectRoot) ? transformedModule(fileURLToPath(url)) : loadUntransformed(url, context, next)
    }
  })

  return { hasLoaded: (path) => requested.has(path), deregister: () => dispose.deregister() }
}

function resolveOrRecord<T>(requested: RequestedFiles, resolveNext: () => T, specifier: string, parentUrl: string | undefined): T {
  try {
    return resolveNext()
  } catch (error) {
    requested.recordMissing(specifier, parentUrl)
    throw error
  }
}
