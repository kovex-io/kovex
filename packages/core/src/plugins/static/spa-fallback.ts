import type { Ctx } from '../../context/ctx.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { HttpMethod } from '../../support/http/http-method.ts'
import { MediaRangeSyntax, parseMediaRanges } from '../../support/http/media-range.ts'
import { MediaType } from '../../support/http/media-type.ts'
import { SEGMENT_SEPARATOR } from '../../routing/path.ts'
import { StaticDefaults } from './static-defaults.ts'
import { StaticConfigError, StaticMessage } from './static-messages.ts'
import { EXTENSION_SEPARATOR, decodedPath, isPlainFileName, staticSegments, withoutTrailingSeparator } from './static-path.ts'

export interface SpaConfig {
  /** The page sent for an unknown path. Default `index.html`. */
  index?: string
  /** Paths under these prefixes keep their 404, so an API under `/api` answers its own errors. Default none. */
  exclude?: readonly string[]
}

function listsHtml(acceptHeader: string | undefined): boolean {
  if (acceptHeader === undefined) return false
  return parseMediaRanges(acceptHeader).some((range) =>
    [range.type, range.subtype].join(MediaRangeSyntax.TypeSeparator) === MediaType.Html && range.quality > 0)
}

const isUnder = (path: string, prefix: string): boolean => path === prefix || path.startsWith(`${prefix}${SEGMENT_SEPARATOR}`)

/** The rule for when an unknown path is answered with the single-page app's index instead of a 404. */
export class SpaFallback {
  readonly index: string
  readonly #exclude: readonly string[]

  constructor(config: SpaConfig) {
    this.index = config.index ?? StaticDefaults.Index
    const exclude = config.exclude ?? []
    if (!isPlainFileName(this.index)) throw new StaticConfigError(StaticMessage.invalidIndex(this.index))
    for (const prefix of exclude) {
      if (!prefix.startsWith(SEGMENT_SEPARATOR)) throw new StaticConfigError(StaticMessage.invalidExclude(prefix))
    }
    this.#exclude = exclude.map(withoutTrailingSeparator)
  }

  /**
   * A browser navigation: a GET that lists `text/html`, whose last segment has no extension, outside the excluded prefixes.
   * `relativePath` is the path below the `Static` prefix; a path that `Static` refuses is never a page.
   */
  wants(ctx: Pick<Ctx, 'method' | 'path' | 'headers'>, relativePath: string): boolean {
    if (ctx.method !== HttpMethod.GET || !listsHtml(ctx.headers[HttpHeader.Accept])) return false
    const decoded = decodedPath(ctx.path)
    if (decoded === undefined || this.#exclude.some((prefix) => isUnder(decoded, prefix))) return false
    const segments = staticSegments(relativePath)
    return segments !== undefined && !(segments.at(-1) ?? '').includes(EXTENSION_SEPARATOR)
  }
}
