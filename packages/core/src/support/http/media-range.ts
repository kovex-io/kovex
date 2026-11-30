export const MediaRangeSyntax = {
  RangeSeparator: ',',
  ParameterSeparator: ';',
  TypeSeparator: '/',
  Wildcard: '*'
} as const

/** The lower-case `type/subtype` of a Content-Type or media range, without its parameters. */
export const mediaTypeOf = (contentType: string): string =>
  (contentType.split(MediaRangeSyntax.ParameterSeparator)[0] ?? '').trim().toLowerCase()

const MAX_QUALITY_DECIMALS = 3
const QUALITY_PARAMETER = new RegExp(
  `^\\s*q\\s*=\\s*(0(?:\\.\\d{0,${MAX_QUALITY_DECIMALS}})?|1(?:\\.0{0,${MAX_QUALITY_DECIMALS}})?)\\s*$`, 'i'
)
const DEFAULT_QUALITY = 1

export interface MediaRange {
  type: string
  subtype: string
  quality: number
}

/** The q-value among `;`-separated parameters; a missing or malformed one is 1. Shared with Accept-Encoding parsing. */
export function qualityFromParameters(parameters: readonly string[]): number {
  const qualityText = parameters.map((parameter) => QUALITY_PARAMETER.exec(parameter)?.[1]).find((q) => q !== undefined)
  return qualityText === undefined ? DEFAULT_QUALITY : Number(qualityText)
}

function parseMediaRange(text: string): MediaRange | undefined {
  const [mediaType = '', ...parameters] = text.split(MediaRangeSyntax.ParameterSeparator)
  const [type, subtype] = mediaType.trim().toLowerCase().split(MediaRangeSyntax.TypeSeparator)
  if (!type || !subtype) return undefined
  return { type, subtype, quality: qualityFromParameters(parameters) }
}

export function parseMediaRanges(acceptHeader: string): MediaRange[] {
  return acceptHeader
    .split(MediaRangeSyntax.RangeSeparator)
    .map(parseMediaRange)
    .filter((range): range is MediaRange => range !== undefined)
}

// The best quality the client gives this exact type; a wildcard does not count, and an unnamed type is 0.
function namedQuality(ranges: readonly MediaRange[], mediaType: string): number {
  const [type, subtype] = mediaType.toLowerCase().split(MediaRangeSyntax.TypeSeparator)
  return ranges
    .filter((range) => range.type === type && range.subtype === subtype)
    .reduce((best, range) => Math.max(best, range.quality), 0)
}

// True when the client names this type with a non-zero quality, and ranks it at least as high as every rival it names.
export function prefersMediaType(acceptHeader: string | undefined, mediaType: string, rivals: readonly string[]): boolean {
  if (acceptHeader === undefined) return false
  const ranges = parseMediaRanges(acceptHeader)
  const preferred = namedQuality(ranges, mediaType)
  return preferred > 0 && rivals.every((rival) => preferred >= namedQuality(ranges, rival))
}
