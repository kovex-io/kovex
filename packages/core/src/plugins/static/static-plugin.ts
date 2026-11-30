import path from 'node:path'
import type { Readable } from 'node:stream'
import type { Plugin } from '../../app/plugin.ts'
import { Phase } from '../../app/request/pipeline.ts'
import type { Ctx } from '../../context/ctx.ts'
import { Reply } from '../../context/reply.ts'
import { SEGMENT_SEPARATOR } from '../../routing/path.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { HttpMethod } from '../../support/http/http-method.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { Bytes } from '../../support/text/units.ts'
import { IMMUTABLE_CACHE, REVALIDATE_CACHE, isFingerprintedAsset, isNotModified, validatorHeaders, validatorsOf } from './cache-policy.ts'
import { nodeFileSystem, type FileStat, type StaticFileSystem } from './file-system.ts'
import { StaticDefaults } from './static-defaults.ts'
import { contentTypeOfFile } from './mime-types.ts'
import { SpaFallback, type SpaConfig } from './spa-fallback.ts'
import { PluginName } from '../../app/plugin-order.ts'
import { StaticConfigError, StaticMessage } from './static-messages.ts'
import { isPlainFileName, isServableRealPath, resolveStaticPath, urlPathOf, withoutTrailingSeparator } from './static-path.ts'

export interface StaticConfig {
  /** The folder whose files are served. It must exist when the plugin is installed. */
  root: string
  /** Only paths under this prefix are served, and the prefix is not part of the file path. Default `/`. */
  prefix?: string
  /** The file a directory request serves. Default `index.html`. */
  index?: string
  /** Send the index for an unknown page that a browser asks for, so a single-page app can route on its own. */
  spa?: boolean | SpaConfig
  /** Which URL paths (below the prefix) may be cached for a year. Default `isFingerprintedAsset`. */
  immutable?: (path: string) => boolean
  /** Default: the disk, through `node:fs`. */
  fileSystem?: StaticFileSystem
}

const BUFFERED_FILE_MAX_KIB = 64

/** A file up to this size is read whole and sent with its length; a larger one is streamed. */
export const BUFFERED_FILE_MAX_BYTES = BUFFERED_FILE_MAX_KIB * Bytes.KiB

const PLUGIN_NAME = PluginName.Static
const SERVED_METHODS: ReadonlySet<string> = new Set([HttpMethod.GET, HttpMethod.HEAD])

interface StaticSettings {
  readonly root: string
  readonly prefix: string
  readonly index: string
  readonly spa: SpaFallback | undefined
  readonly immutable: (path: string) => boolean
  readonly fileSystem: StaticFileSystem
}

interface FoundFile {
  readonly realPath: string
  readonly urlPath: string
  readonly info: FileStat
}

function spaFallbackFor(spa: StaticConfig['spa']): SpaFallback | undefined {
  if (spa === undefined || spa === false) return undefined
  return new SpaFallback(spa === true ? {} : spa)
}

function settingsFor(config: StaticConfig, exists: (path: string) => boolean): StaticSettings {
  const root = path.resolve(config.root)
  const prefix = config.prefix ?? StaticDefaults.Prefix
  const index = config.index ?? StaticDefaults.Index
  if (!exists(root)) throw new StaticConfigError(StaticMessage.rootMissing(root))
  if (!prefix.startsWith(SEGMENT_SEPARATOR)) throw new StaticConfigError(StaticMessage.invalidPrefix(prefix))
  if (!isPlainFileName(index)) throw new StaticConfigError(StaticMessage.invalidIndex(index))
  return {
    root,
    prefix: withoutTrailingSeparator(prefix),
    index,
    spa: spaFallbackFor(config.spa),
    immutable: config.immutable ?? isFingerprintedAsset,
    fileSystem: config.fileSystem ?? nodeFileSystem
  }
}

/** Serves files for a request that no route took. Everything it refuses or does not find is passed on, so the answer is the kernel's 404. */
class StaticFiles {
  readonly #settings: StaticSettings
  #realRoot: string | undefined

  constructor(settings: StaticSettings) {
    this.#settings = settings
  }

  async serve(ctx: Ctx, next: () => Promise<Reply>): Promise<Reply> {
    const relativePath = this.#relativePath(ctx)
    if (relativePath === undefined) return next()
    const file = await this.#find(relativePath)
    if (file !== undefined) return this.#reply(ctx, file, this.#cacheControlOf(file))
    const spa = this.#settings.spa
    if (spa === undefined || !spa.wants(ctx, relativePath)) return next()
    const page = await this.#find(`${SEGMENT_SEPARATOR}${spa.index}`)
    return page === undefined ? next() : this.#reply(ctx, page, REVALIDATE_CACHE)
  }

  #relativePath(ctx: Ctx): string | undefined {
    if (ctx.route !== undefined || !SERVED_METHODS.has(ctx.method)) return undefined
    const { prefix } = this.#settings
    if (ctx.path === prefix) return SEGMENT_SEPARATOR
    return ctx.path.startsWith(`${prefix}${SEGMENT_SEPARATOR}`) ? ctx.path.slice(prefix.length) : undefined
  }

  #cacheControlOf(file: FoundFile): string {
    return this.#settings.immutable(file.urlPath) ? IMMUTABLE_CACHE : REVALIDATE_CACHE
  }

  /** The file a request path names: the path itself, or the index of a directory, still under the real root after symlinks. */
  async #find(relativePath: string): Promise<FoundFile | undefined> {
    const { root, fileSystem } = this.#settings
    const resolved = resolveStaticPath(root, relativePath)
    if (resolved === undefined) return undefined
    const candidate = await this.#fileOrIndex(resolved)
    if (candidate === undefined) return undefined
    const realPath = await fileSystem.realpath(candidate.path)
    if (!isServableRealPath(await this.#realRootPath(), realPath)) return undefined
    return { realPath, urlPath: urlPathOf(root, candidate.path), info: candidate.info }
  }

  async #fileOrIndex(resolved: string): Promise<{ path: string; info: FileStat } | undefined> {
    const { fileSystem, index } = this.#settings
    const info = await fileSystem.stat(resolved)
    if (info?.isFile) return { path: resolved, info }
    if (!info?.isDirectory) return undefined
    const indexPath = path.join(resolved, index)
    const indexInfo = await fileSystem.stat(indexPath)
    return indexInfo?.isFile ? { path: indexPath, info: indexInfo } : undefined
  }

  async #realRootPath(): Promise<string> {
    this.#realRoot ??= await this.#settings.fileSystem.realpath(this.#settings.root)
    return this.#realRoot
  }

  async #reply(ctx: Ctx, file: FoundFile, cacheControl: string): Promise<Reply> {
    const validators = validatorsOf(file.info)
    const headers = validatorHeaders(validators, cacheControl)
    if (isNotModified(ctx.headers, file.info, validators)) return new Reply(HttpStatus.NotModified, headers, null)
    headers[HttpHeader.ContentType] = contentTypeOfFile(file.realPath)
    return new Reply(HttpStatus.OK, headers, await this.#bodyOf(file))
  }

  async #bodyOf(file: FoundFile): Promise<Buffer | Readable> {
    const { fileSystem } = this.#settings
    return file.info.size <= BUFFERED_FILE_MAX_BYTES ? fileSystem.readFile(file.realPath) : fileSystem.openStream(file.realPath)
  }
}

/**
 * Serves the files under `root` for GET and HEAD requests that no route took, with validators and cache headers. A path
 * that escapes `root`, names a hidden file or is malformed gets the usual 404.
 */
export const Static: Plugin<StaticConfig> = {
  name: PLUGIN_NAME,
  install(app, config) {
    const files = new StaticFiles(settingsFor(config, (candidate) => app.runtime.exists(candidate)))
    app.intercept(Phase.Fallback, (ctx, next) => files.serve(ctx, next))
  }
}
