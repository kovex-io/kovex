import type { Ctx } from '../../context/ctx.ts'
import { HttpHeader } from '../../support/http/http-header.ts'

export const BEARER_SCHEME = 'Bearer'

const SCHEME_SEPARATOR = ' '
const PREFIX = `${BEARER_SCHEME.toLowerCase()}${SCHEME_SEPARATOR}`

/** The credential after a case-insensitive `Bearer ` prefix, or undefined when the header is absent or another scheme. */
export function bearerToken(ctx: Ctx): string | undefined {
  const header = ctx.headers[HttpHeader.Authorization]
  if (header === undefined || !header.toLowerCase().startsWith(PREFIX)) return undefined
  const token = header.slice(PREFIX.length).trim()
  return token === '' ? undefined : token
}
