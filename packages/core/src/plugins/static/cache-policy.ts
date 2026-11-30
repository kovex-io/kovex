import type { FileStat } from './file-system.ts'
import { LIST_ITEM_SEPARATOR } from '../../support/http/header-list.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { Duration, Radix } from '../../support/text/units.ts'
import { SEGMENT_SEPARATOR } from '../../routing/path.ts'
import { EXTENSION_SEPARATOR } from './static-path.ts'

export const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable'
export const REVALIDATE_CACHE = 'no-cache'

const FINGERPRINT_MIN_LENGTH = 8

const Fingerprint = {
  Folder: '/assets/',
  NameSeparators: /[-.]/,
  Digit: /\d/
} as const

const HASH_PART = new RegExp(`^\\w{${FINGERPRINT_MIN_LENGTH},}$`)
const WEAK_PREFIX = 'W/'
const ANY_ENTITY = '*'

/**
 * True for a file under `/assets/` whose name carries a hash before its extension: a part of 8 or more letters, digits
 * or underscores with at least one digit (`index-B3k9xq2L.js`, `main.3f9a1c2b.css`). Only such a file can change its
 * name when its content changes, so only such a file is safe to cache for a year.
 */
export function isFingerprintedAsset(urlPath: string): boolean {
  if (!urlPath.startsWith(Fingerprint.Folder)) return false
  const fileName = urlPath.slice(urlPath.lastIndexOf(SEGMENT_SEPARATOR) + 1)
  const extensionStart = fileName.lastIndexOf(EXTENSION_SEPARATOR)
  if (extensionStart < 1) return false
  return fileName.slice(0, extensionStart).split(Fingerprint.NameSeparators).some((part) => HASH_PART.test(part) && Fingerprint.Digit.test(part))
}

/** The weak validators of a file: an entity tag of its size and time, and the time as an HTTP date. */
export interface FileValidators {
  readonly etag: string
  readonly lastModified: string
}

const hex = (value: number): string => Math.floor(value).toString(Radix.Hex)

export const validatorsOf = (file: FileStat): FileValidators => ({
  etag: `${WEAK_PREFIX}"${hex(file.size)}-${hex(file.mtimeMs)}"`,
  lastModified: new Date(file.mtimeMs).toUTCString()
})

export const validatorHeaders = (validators: FileValidators, cacheControl: string): Record<string, string> => ({
  [HttpHeader.ETag]: validators.etag,
  [HttpHeader.LastModified]: validators.lastModified,
  [HttpHeader.CacheControl]: cacheControl
})

const withoutWeakPrefix = (tag: string): string => (tag.startsWith(WEAK_PREFIX) ? tag.slice(WEAK_PREFIX.length) : tag)

function listsEntityTag(header: string, etag: string): boolean {
  if (header.trim() === ANY_ENTITY) return true
  return header.split(LIST_ITEM_SEPARATOR).some((item) => withoutWeakPrefix(item.trim()) === withoutWeakPrefix(etag))
}

function isNotModifiedSince(header: string, file: FileStat): boolean {
  const since = Date.parse(header)
  return !Number.isNaN(since) && Math.floor(file.mtimeMs / Duration.Second) * Duration.Second <= since
}

/** RFC 9110 section 13.2.2: `If-None-Match` decides when present; `If-Modified-Since` only when it is absent. */
export function isNotModified(requestHeaders: Readonly<Record<string, string | undefined>>, file: FileStat, validators: FileValidators): boolean {
  const ifNoneMatch = requestHeaders[HttpHeader.IfNoneMatch]
  if (ifNoneMatch !== undefined) return listsEntityTag(ifNoneMatch, validators.etag)
  const ifModifiedSince = requestHeaders[HttpHeader.IfModifiedSince]
  return ifModifiedSince !== undefined && isNotModifiedSince(ifModifiedSince, file)
}
