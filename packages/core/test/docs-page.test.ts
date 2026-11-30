import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { renderDocsPage, scriptJson } from '../src/plugins/docs/docs-page.ts'
import { escapeHtml } from '../src/plugins/docs/html.ts'
import { SwaggerUiPins } from '../src/plugins/docs/swagger-ui-pins.ts'

const SPEC_URL = '/openapi.json'
const SCRIPT_CLOSE = '</script>'
const SHA384_BASE64_LENGTH = 64
const SHA384_PREFIX = 'sha384-'
const VERSION_PATTERN = /^\d+\.\d+\.\d+$/
const INTEGRITY_PATTERN = new RegExp(`^${SHA384_PREFIX}[A-Za-z0-9+/]{${SHA384_BASE64_LENGTH}}$`)

const page = (title = 'Test API', specUrl = SPEC_URL) => renderDocsPage({ title, specUrl, pins: SwaggerUiPins })

describe('the docs page', () => {
  test('every external asset carries its pinned integrity and crossorigin', () => {
    const html = page()
    assert.ok(html.includes(`href="${SwaggerUiPins.css.url}" integrity="${SwaggerUiPins.css.integrity}" crossorigin="anonymous"`))
    assert.ok(html.includes(`src="${SwaggerUiPins.bundle.url}" integrity="${SwaggerUiPins.bundle.integrity}" crossorigin="anonymous"`))
  })

  test('a title containing a script tag is escaped', () => {
    const html = page('<script>alert(1)</script>')
    assert.equal(html.includes('<script>alert(1)'), false)
    assert.ok(html.includes('&lt;script&gt;alert(1)'))
  })

  test('a spec url containing the closing script tag cannot close the script block', () => {
    const html = page('Test API', `/x${SCRIPT_CLOSE}<script>alert(1)${SCRIPT_CLOSE}`)
    // One closes the bundle script and one closes the inline script; an injected one would add a third.
    assert.equal(html.split(SCRIPT_CLOSE).length - 1, 2)
  })

  test('the spec url is passed to the UI as a JSON string', () => {
    assert.ok(page().includes(`url: ${JSON.stringify(SPEC_URL)}`))
  })
})

describe('the escaping helpers', () => {
  test('escapeHtml replaces the characters that open a tag or an attribute', () => {
    assert.equal(escapeHtml(`<a href="x">&'`), '&lt;a href=&quot;x&quot;&gt;&amp;&#39;')
  })

  test('scriptJson keeps a closing tag from appearing inside a script block', () => {
    assert.equal(scriptJson('</script>').includes('<'), false)
  })
})

describe('the pinned assets file', () => {
  test('the version and both integrity values are well formed', () => {
    assert.match(SwaggerUiPins.version, VERSION_PATTERN)
    assert.match(SwaggerUiPins.css.integrity, INTEGRITY_PATTERN)
    assert.match(SwaggerUiPins.bundle.integrity, INTEGRITY_PATTERN)
  })
})
