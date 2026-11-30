import path from 'node:path'
import { CHARSET_UTF8, ContentType, MediaType } from '../../support/http/media-type.ts'

const Media = {
  Css: 'text/css',
  JavaScript: 'text/javascript',
  Xml: 'application/xml',
  Svg: 'image/svg+xml',
  Png: 'image/png',
  Jpeg: 'image/jpeg',
  Gif: 'image/gif',
  Webp: 'image/webp',
  Avif: 'image/avif',
  Icon: 'image/x-icon',
  Woff: 'font/woff',
  Woff2: 'font/woff2',
  Ttf: 'font/ttf',
  Otf: 'font/otf',
  Pdf: 'application/pdf',
  Wasm: 'application/wasm',
  Manifest: 'application/manifest+json',
  Mp4: 'video/mp4',
  Webm: 'video/webm',
  Mp3: 'audio/mpeg',
  Zip: 'application/zip'
} as const

const text = (mediaType: string): string => `${mediaType}${CHARSET_UTF8}`

const CONTENT_TYPE_BY_EXTENSION: ReadonlyMap<string, string> = new Map(Object.entries({
  html: ContentType.Html,
  css: text(Media.Css),
  js: text(Media.JavaScript),
  mjs: text(Media.JavaScript),
  json: ContentType.Json,
  map: ContentType.Json,
  txt: ContentType.Text,
  xml: text(Media.Xml),
  svg: Media.Svg,
  png: Media.Png,
  jpg: Media.Jpeg,
  jpeg: Media.Jpeg,
  gif: Media.Gif,
  webp: Media.Webp,
  avif: Media.Avif,
  ico: Media.Icon,
  woff: Media.Woff,
  woff2: Media.Woff2,
  ttf: Media.Ttf,
  otf: Media.Otf,
  pdf: Media.Pdf,
  wasm: Media.Wasm,
  webmanifest: text(Media.Manifest),
  mp4: Media.Mp4,
  webm: Media.Webm,
  mp3: Media.Mp3,
  zip: Media.Zip
}))

/** The `Content-Type` for a file name by its extension; `application/octet-stream` when the extension is not known. */
export function contentTypeOfFile(fileName: string): string {
  const extension = path.extname(fileName).slice(1).toLowerCase()
  return CONTENT_TYPE_BY_EXTENSION.get(extension) ?? MediaType.OctetStream
}
