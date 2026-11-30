import { HttpHeader, MediaType } from '../../src/index.ts'

export const BOUNDARY = 'kovexTestBoundary'
const CRLF = '\r\n'

export interface PartInit {
  readonly disposition: string
  readonly contentType?: string
  readonly content?: string | Buffer
}

export const textPart = (name: string, content: string): PartInit => ({ disposition: `form-data; name="${name}"`, content })

export const filePart = (name: string, filename: string, content: string | Buffer = '', contentType?: string): PartInit => ({
  disposition: `form-data; name="${name}"; filename="${filename}"`,
  content,
  ...(contentType === undefined ? {} : { contentType })
})

export function multipartBody(parts: readonly PartInit[], boundary: string = BOUNDARY, closing = true): Buffer {
  const chunks: Buffer[] = []
  for (const part of parts) {
    const typeLine = part.contentType === undefined ? '' : `${HttpHeader.ContentType}: ${part.contentType}${CRLF}`
    chunks.push(Buffer.from(`--${boundary}${CRLF}Content-Disposition: ${part.disposition}${CRLF}${typeLine}${CRLF}`), Buffer.from(part.content ?? ''), Buffer.from(CRLF))
  }
  chunks.push(Buffer.from(closing ? `--${boundary}--${CRLF}` : ''))
  return Buffer.concat(chunks)
}

export const multipartHeaders = (boundary: string = BOUNDARY): Record<string, string> => ({
  [HttpHeader.ContentType]: `${MediaType.Multipart}; boundary=${boundary}`
})
