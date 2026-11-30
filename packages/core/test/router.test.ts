import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Router } from '../src/routing/router.ts'

const mk = (routes: [string, string][]) => {
  const r = new Router<string>()
  for (const [m, p] of routes) r.add(m, p, `${m} ${p}`)
  return r
}

test('static route matches', () => {
  const m = mk([['GET', '/users']]).find('GET', '/users')
  assert.equal(m.kind, 'found')
  assert.equal(m.kind === 'found' && m.value, 'GET /users')
})

test('param is decoded', () => {
  const r = mk([['GET', '/files/:name']])
  const a = r.find('GET', '/files/a%2Fb')
  assert.equal(a.kind === 'found' && a.params.name, 'a/b')
  const b = r.find('GET', '/files/%E4%BD%A0')
  assert.equal(b.kind === 'found' && b.params.name, '你')
})

test('malformed encoding is rejected without throwing', () => {
  const r = mk([['GET', '/x/:v']])
  assert.deepEqual(r.find('GET', '/x/%E0%A4%A'), { kind: 'not-found' })
})

test('priority static > param > wildcard', () => {
  const r = mk([['GET', '/a/me'], ['GET', '/a/:id'], ['GET', '/a/*']])
  const pick = (p: string) => { const m = r.find('GET', p); return m.kind === 'found' ? m : assert.fail(p) }
  assert.equal(pick('/a/me').value, 'GET /a/me')
  assert.equal(pick('/a/42').value, 'GET /a/:id')
  const w = pick('/a/x/y')
  assert.equal(w.value, 'GET /a/*')
  assert.equal(w.params.wildcard, 'x/y')
})

test('a wildcard route refuses a param named wildcard, which would share its key', () => {
  assert.throws(() => mk([['GET', '/:wildcard/*']]), { message: 'Param ":wildcard" and the wildcard share the key "wildcard": /:wildcard/*' })
})

test('a param named wildcard is allowed on a route without a wildcard', () => {
  const m = mk([['GET', '/:wildcard/x']]).find('GET', '/a/x')
  assert.equal(m.kind === 'found' && m.params.wildcard, 'a')
})

test('backtracks from static to param branch', () => {
  const r = mk([['GET', '/a/b/c'], ['GET', '/a/:x/d']])
  const m = r.find('GET', '/a/b/d')
  assert.equal(m.kind === 'found' && m.value, 'GET /a/:x/d')
  assert.equal(m.kind === 'found' && m.params.x, 'b')
})

test('trailing slash ignored, root only matches root', () => {
  const r = mk([['GET', '/users'], ['GET', '/']])
  assert.equal(r.find('GET', '/users/').kind, 'found')
  assert.equal(r.find('GET', '/').kind, 'found')
  assert.equal(r.find('GET', '/nope').kind, 'not-found')
})

test('405 lists allowed methods', () => {
  const r = mk([['GET', '/u'], ['POST', '/u']])
  assert.deepEqual(r.find('DELETE', '/u'), { kind: 'method-not-allowed', allow: ['GET', 'HEAD', 'POST'] })
})

test('HEAD falls back to GET', () => {
  assert.equal(mk([['GET', '/u']]).find('HEAD', '/u').kind, 'found')
})

test('unknown path is not-found', () => {
  assert.equal(mk([['GET', '/u']]).find('GET', '/zzz').kind, 'not-found')
})

test('duplicate and conflicting registrations throw', () => {
  const r = mk([['GET', '/u/:id']])
  assert.throws(() => r.add('GET', '/u/:id', 'x'), /Duplicate/)
  assert.throws(() => r.add('POST', '/u/:other', 'x'), /Conflicting/)
})

test('each registration error names the rule and the pattern', () => {
  const r = mk([['GET', '/u/:id'], ['GET', '/files/*']])
  assert.throws(() => r.add('GET', 'u', 'x'), { message: 'Route must start with "/": u' })
  assert.throws(() => r.add('GET', '/a/*/b', 'x'), { message: 'Wildcard must be the last segment: /a/*/b' })
  assert.throws(() => r.add('GET', '/a/:', 'x'), { message: 'Empty param name: /a/:' })
  assert.throws(() => r.add('GET', '/u/:id', 'x'), { message: 'Duplicate route: GET /u/:id' })
  assert.throws(() => r.add('GET', '/files/*', 'x'), { message: 'Duplicate route: GET /files/*' })
  assert.throws(() => r.add('POST', '/u/:other', 'x'), { message: 'Conflicting param names ":id" and ":other": /u/:other' })
})

test('params have a null prototype and __proto__ is just a value', () => {
  const m = mk([['GET', '/p/:k']]).find('GET', '/p/__proto__')
  assert.ok(m.kind === 'found')
  assert.equal(Object.getPrototypeOf(m.params), null)
  assert.equal(m.params.k, '__proto__')
  assert.equal(Reflect.get({}, 'k'), undefined)
})

for (const pattern of ['/r/:id(\\d+)', '/o/:id?', '/m/:a-:b', '/m/a-:b', '/x/:id*', '/x/:1st']) {
  test(`the pattern ${pattern} is refused at registration`, () => {
    const router = new Router<number>()
    assert.throws(() => router.add('GET', pattern, 1), (err: Error) => {
      assert.match(err.message, /not supported|must be a whole segment/)
      assert.ok(err.message.includes(pattern), err.message)
      return true
    })
  })
}

test('ordinary param names are accepted', () => {
  const router = new Router<number>()
  for (const pattern of ['/u/:id', '/v/:user_id', '/w/:_x9']) router.add('GET', pattern, 1)
  assert.equal(router.find('GET', '/v/7').kind, 'found')
})

test('a colon in a matched path is still plain text', () => {
  const found = mk([['GET', '/t/:v']]).find('GET', '/t/a:b')
  assert.equal(found.kind === 'found' && found.params.v, 'a:b')
})

for (const refused of ['/:wildcard/*', '/:a/*/b', '/:a/:1st', '/:a/b:c', '/:a/:']) {
  test(`the refused pattern ${refused} leaves nothing in the router`, () => {
    const r = mk([])
    assert.throws(() => r.add('GET', refused, 'x'))
    r.add('GET', '/:id/x', 'kept')
    const m = r.find('GET', '/7/x')
    assert.deepEqual(m.kind === 'found' && { ...m.params }, { id: '7' })
  })
}

test('a param name repeated in one pattern keeps the outer capture when a wildcard answers', () => {
  const r = mk([['GET', '/d/:id/*'], ['GET', '/d/:id/:id/z']])
  const m = r.find('GET', '/d/1/2/q')
  assert.ok(m.kind === 'found')
  assert.deepEqual({ ...m.params }, { id: '1', wildcard: '2/q' })
})
