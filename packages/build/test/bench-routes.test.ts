import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { allRouteLabels, parseListening, routesFor } from '../../../scripts/lib/bench-routes.ts'

const PORT = 4321
const COOKIE = 'kovex.sid=abc.def'
const ASSET_LABEL = 'GET /assets/app-3f9a1c2b.js'

describe('benchmark routes', () => {
  test('a server without routes of its own is measured on the two shared routes', () => {
    assert.deepEqual(routesFor('kovex').map((route) => route.label), ['GET /users/:id', 'POST /users'])
  })

  test('the session server is measured on the read route only, and the static server on its asset', () => {
    assert.deepEqual(routesFor('kovex-session').map((route) => route.label), ['GET /users/:id'])
    assert.deepEqual(routesFor('kovex-static').map((route) => route.label), [ASSET_LABEL])
  })

  test('the table has one column per distinct route label, in first-seen order', () => {
    assert.deepEqual(allRouteLabels(['kovex', 'kovex-session', 'kovex-static']), ['GET /users/:id', 'POST /users', ASSET_LABEL])
  })

  test('a listening line gives the port and the headers the load generator must send', () => {
    assert.deepEqual(parseListening(JSON.stringify({ msg: 'listening', port: PORT, headers: { cookie: COOKIE } })), { port: PORT, headers: { cookie: COOKIE } })
  })

  test('a listening line without headers sends none', () => {
    assert.deepEqual(parseListening(JSON.stringify({ msg: 'listening', port: PORT })), { port: PORT, headers: {} })
  })

  test('a line that is not a listening line, or is not JSON, is ignored', () => {
    assert.equal(parseListening(JSON.stringify({ msg: 'started', port: PORT })), undefined)
    assert.equal(parseListening('not json'), undefined)
  })

  test('headers that are not all text are refused', () => {
    assert.equal(parseListening(JSON.stringify({ msg: 'listening', port: PORT, headers: { cookie: 1 } })), undefined)
  })
})
