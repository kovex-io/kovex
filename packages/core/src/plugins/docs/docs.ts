import type { Plugin } from '../../app/plugin.ts'
import type { KovexBuilder } from '../../app/builder.ts'
import { buildOpenApiDocument, type OpenApiInfo, type OpenApiDocument } from '../../openapi/document.ts'
import { renderDocsPage } from './docs-page.ts'
import { SwaggerUiPins } from './swagger-ui-pins.ts'
import { HttpMethod } from '../../support/http/http-method.ts'
import { HttpHeader } from '../../support/http/http-header.ts'
import { HttpStatus } from '../../support/http/status.ts'
import { Reply } from '../../context/reply.ts'
import { ContentType } from '../../support/http/media-type.ts'
import { resolveToggle, ToggleValue } from '../../support/runtime/toggle.ts'

export const DocsEnv = {
  Variable: 'KOVEX_DOCS',
  On: ToggleValue.On,
  Off: ToggleValue.Off,
} as const

export interface DocsConfig {
  /** The title and version of the API document. */
  info: OpenApiInfo
  /** Serve the docs. Default: in development only; KOVEX_DOCS=on or off decides first. */
  enabled?: boolean
  /** Where the Swagger UI page is served. Default `/docs`. */
  path?: string
  /** Where the OpenAPI document is served. Default `/openapi.json`. */
  specPath?: string
}

export function resolveDocsEnabled(input: {
  env?: string
  option?: boolean
  dev: boolean
}): boolean {
  return resolveToggle({ env: input.env, option: input.option, fallback: input.dev })
}

const PLUGIN_NAME = 'docs'

const DEFAULT_PATH = '/docs'
const DEFAULT_SPEC_PATH = '/openapi.json'

/** Serves the app's OpenAPI document and a Swagger UI page for it, as hidden routes. Off in production unless enabled. */
export const Docs: Plugin<DocsConfig> = {
  name: PLUGIN_NAME,
  install(app: KovexBuilder, config: DocsConfig) {
    const enabled = resolveDocsEnabled({
      env: app.runtime.env[DocsEnv.Variable],
      option: config.enabled,
      dev: app.dev,
    })
    if (!enabled) return
    app.registerDocs(config.info)
    const specPath = config.specPath ?? DEFAULT_SPEC_PATH
    const docsPath = config.path ?? DEFAULT_PATH
    registerSpecRoute(app, specPath, documentSource(app, config.info))
    registerPageRoute(app, docsPath, renderDocsPage({ title: config.info.title, specUrl: specPath, pins: SwaggerUiPins }))
  },
}

// The document compiled at build time when there is one, otherwise built once from the routes on first use.
function documentSource(app: KovexBuilder, info: OpenApiInfo): () => OpenApiDocument {
  let built: OpenApiDocument | undefined
  return () => {
    const compiled = app.artifacts.openapi()
    if (compiled !== undefined) return compiled
    built ??= buildOpenApiDocument(app.routes(), info, { securitySchemes: app.securitySchemes(), errors: app.errorContract() })
    return built
  }
}

function registerSpecRoute(app: KovexBuilder, path: string, document: () => OpenApiDocument): void {
  app.route(HttpMethod.GET, path, () => document(), { hidden: true })
}

function registerPageRoute(app: KovexBuilder, path: string, html: string): void {
  app.route(HttpMethod.GET, path, () => new Reply(HttpStatus.OK, { [HttpHeader.ContentType]: ContentType.Html }, html), { hidden: true })
}
