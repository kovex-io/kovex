import type { Plugin } from '../../app/plugin.ts'
import type { Reply } from '../../context/reply.ts'
import { HeaderValue, HttpHeader } from '../../support/http/http-header.ts'
import { Phase } from '../../app/request/pipeline.ts'

export interface SecurityHeadersConfig {
  /** The `Strict-Transport-Security` value. Not sent by default. */
  strictTransportSecurity?: string
  /**
   * Applies to every reply, including the Docs page. The Docs UI loads Swagger UI from a CDN with an inline
   * script and inline style, so allow the CDN origin and its inline script and style, or /docs will not render.
   */
  contentSecurityPolicy?: string
  /** Default `DENY`. */
  frameOptions?: 'DENY' | 'SAMEORIGIN'
  /** Default `no-referrer`. */
  referrerPolicy?: string
}

const PLUGIN_NAME = 'security-headers'
const NoSniff = 'nosniff'
const DefaultFrameOptions = 'DENY'
const DefaultReferrerPolicy = 'no-referrer'

type HeaderEntry = readonly [name: string, value: string | undefined]

function headerEntries(settings: SecurityHeadersConfig): HeaderEntry[] {
  return [
    [HttpHeader.XContentTypeOptions, NoSniff],
    [HttpHeader.XFrameOptions, settings.frameOptions ?? DefaultFrameOptions],
    [HttpHeader.ReferrerPolicy, settings.referrerPolicy ?? DefaultReferrerPolicy],
    [HttpHeader.CrossOriginOpenerPolicy, HeaderValue.SameOrigin],
    [HttpHeader.StrictTransportSecurity, settings.strictTransportSecurity],
    [HttpHeader.ContentSecurityPolicy, settings.contentSecurityPolicy]
  ]
}

// A handler may have written the header in any letter case, and its own header is the one that is sent.
function applyHeaders(reply: Reply, entries: readonly HeaderEntry[]): Reply {
  const present = new Set(Object.keys(reply.headers).map((name) => name.toLowerCase()))
  for (const [name, value] of entries) {
    if (value !== undefined && !present.has(name)) reply.headers[name] = value
  }
  return reply
}

/**
 * Adds `X-Content-Type-Options: nosniff`, `X-Frame-Options`, `Referrer-Policy` and `Cross-Origin-Opener-Policy` to every
 * reply, and HSTS and CSP when configured. A header the handler set itself is kept.
 */
export const SecurityHeaders: Plugin<SecurityHeadersConfig | void> = {
  name: PLUGIN_NAME,
  install(app, config) {
    const entries = headerEntries(config ?? {})
    app.intercept(Phase.Security, async (_ctx, next) => applyHeaders(await next(), entries))
  }
}
