import type { SwaggerUiPins as PinSet } from './swagger-ui-pins.ts'
import { escapeHtml } from './html.ts'
import { unicodeEscape } from '../../support/text/text.ts'

export interface DocsPageInput {
  title: string
  specUrl: string
  pins: typeof PinSet
}

const SCRIPT_SPECIAL = /[<>&\u2028\u2029]/g
const STYLE = 'body { margin: 0; background: #fafafa; }'

// A JSON string that cannot close the script block it sits in: markup and line separators are written as escapes.
export function scriptJson(value: string): string {
  return JSON.stringify(value).replace(SCRIPT_SPECIAL, unicodeEscape)
}

function headLines(input: DocsPageInput): string[] {
  const { pins } = input
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="UTF-8">',
    `  <title>${escapeHtml(input.title)} Docs</title>`,
    `  <link rel="stylesheet" href="${escapeHtml(pins.css.url)}" integrity="${pins.css.integrity}" crossorigin="anonymous">`,
    `  <style>${STYLE}</style>`,
    '</head>'
  ]
}

function bodyLines(input: DocsPageInput): string[] {
  const { pins } = input
  return [
    '<body>',
    '  <div id="swagger-ui"></div>',
    `  <script src="${escapeHtml(pins.bundle.url)}" integrity="${pins.bundle.integrity}" crossorigin="anonymous"></script>`,
    '  <script>',
    `    window.onload = () => { window.ui = SwaggerUIBundle({ url: ${scriptJson(input.specUrl)}, dom_id: '#swagger-ui' }) }`,
    '  </script>',
    '</body>',
    '</html>',
    ''
  ]
}

export function renderDocsPage(input: DocsPageInput): string {
  return [...headLines(input), ...bodyLines(input)].join('\n')
}
