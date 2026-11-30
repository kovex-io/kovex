import path from 'node:path'
import { SEGMENT_SEPARATOR } from '../../routing/path.ts'

export const EXTENSION_SEPARATOR = '.'

const PathSyntax = {
  Hidden: '.',
  Backslash: '\\',
  NullByte: '\u0000',
  Parent: '..'
} as const

function decodeOnce(requestPath: string): string | undefined {
  try {
    return decodeURIComponent(requestPath)
  } catch {
    return undefined
  }
}

const hasForbiddenCharacter = (decoded: string): boolean =>
  decoded.includes(PathSyntax.NullByte) || decoded.includes(PathSyntax.Backslash)

const isHiddenName = (name: string): boolean => name.startsWith(PathSyntax.Hidden)

const isServableSegment = (segment: string): boolean => segment !== '' && !isHiddenName(segment)

/**
 * The decoded segments of a request path, or `undefined` when the path must be refused: a malformed escape, a null byte,
 * a backslash, an empty segment (a double slash), or a segment that starts with a dot (`.`, `..`, `.env`, `.git`).
 * The path is decoded once, so `%252e%252e` stays the literal name `%2e%2e`. One trailing slash is allowed.
 */
export function staticSegments(requestPath: string): readonly string[] | undefined {
  const decoded = decodeOnce(requestPath)
  if (decoded === undefined || !decoded.startsWith(SEGMENT_SEPARATOR) || hasForbiddenCharacter(decoded)) return undefined
  const segments = decoded.slice(SEGMENT_SEPARATOR.length).split(SEGMENT_SEPARATOR)
  if (segments.at(-1) === '') segments.pop()
  return segments.every(isServableSegment) ? segments : undefined
}

/** True when `candidate` is `root` or lies under it. */
export function isInside(root: string, candidate: string): boolean {
  const relative = path.relative(root, candidate)
  return relative.split(path.sep)[0] !== PathSyntax.Parent && !path.isAbsolute(relative)
}

/** The file a request path names under `root`, or `undefined` to refuse it. Pure: nothing is read from the disk. */
export function resolveStaticPath(root: string, requestPath: string): string | undefined {
  const segments = staticSegments(requestPath)
  if (segments === undefined) return undefined
  const resolved = path.join(root, ...segments)
  return isInside(root, resolved) ? resolved : undefined
}

/** True when a path with symlinks resolved still lies under `root` and none of its names below `root` is hidden. */
export function isServableRealPath(realRoot: string, realFile: string): boolean {
  return isInside(realRoot, realFile) && path.relative(realRoot, realFile).split(path.sep).every((name) => !isHiddenName(name))
}

/** True for a single file name: no separator, no escape, not hidden. */
export const isPlainFileName = (name: string): boolean => staticSegments(`${SEGMENT_SEPARATOR}${name}`)?.length === 1 && !name.includes(SEGMENT_SEPARATOR)

/** The root-relative URL path of a file under `root`, as a request names it. */
export const urlPathOf = (root: string, file: string): string =>
  `${SEGMENT_SEPARATOR}${path.relative(root, file).split(path.sep).join(SEGMENT_SEPARATOR)}`

/** A prefix without its trailing slash, so `/api/` and `/api` name the same place. */
export const withoutTrailingSeparator = (prefix: string): string =>
  prefix.endsWith(SEGMENT_SEPARATOR) ? prefix.slice(0, -SEGMENT_SEPARATOR.length) : prefix

/** The path a request names after decoding, as the file rule reads it, or `undefined` when that rule refuses it. */
export function decodedPath(requestPath: string): string | undefined {
  const segments = staticSegments(requestPath)
  return segments === undefined ? undefined : `${SEGMENT_SEPARATOR}${segments.join(SEGMENT_SEPARATOR)}`
}
