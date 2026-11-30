import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CookieDefaults, CookieError, SameSite } from '../src/plugins/cookies/index.ts'
import { cookieOptionsFor, parseCookieHeader, serializeCookie } from '../src/plugins/cookies/cookie-header.ts'

const SECURE_LAX = CookieDefaults

test('parseCookieHeader reads every pair', () => {
  const cookies = parseCookieHeader('a=1; b=2')
  assert.equal(cookies.get('a'), '1')
  assert.equal(cookies.get('b'), '2')
})

test('parseCookieHeader of no header is empty', () => {
  assert.equal(parseCookieHeader(undefined).size, 0)
})

test('the first of two cookies with one name wins', () => {
  assert.equal(parseCookieHeader('a=1; a=2').get('a'), '1')
})

test('a quoted value is unquoted and a percent-encoded value decoded', () => {
  const cookies = parseCookieHeader('a="x y"; b=a%20b%3Bc')
  assert.equal(cookies.get('a'), 'x y')
  assert.equal(cookies.get('b'), 'a b;c')
})

test('a malformed percent sequence is kept as sent', () => {
  assert.equal(parseCookieHeader('a=%E0%A4%A').get('a'), '%E0%A4%A')
})

test('a pair without "=" is skipped', () => {
  const cookies = parseCookieHeader('junk; a=1')
  assert.equal(cookies.size, 1)
  assert.equal(cookies.get('a'), '1')
})

test('a cookie named __proto__ is an ordinary entry that pollutes nothing', () => {
  const cookies = parseCookieHeader('__proto__=x; constructor=y')
  assert.equal(cookies.get('__proto__'), 'x')
  assert.equal(Object.getPrototypeOf({}), Object.prototype)
  assert.equal(Reflect.get(Object.prototype, 'x'), undefined)
})

test('serializeCookie writes the given attributes in a fixed order', () => {
  assert.equal(serializeCookie('sid', 'abc', SECURE_LAX), 'sid=abc; Path=/; HttpOnly; Secure; SameSite=Lax')
})

test('every attribute is written in its place', () => {
  const written = serializeCookie('sid', 'abc', { ...SECURE_LAX, domain: 'example.com', maxAgeSeconds: 60 })
  assert.equal(written, 'sid=abc; Path=/; Domain=example.com; Max-Age=60; HttpOnly; Secure; SameSite=Lax')
})

test('in development the default cookie is not Secure', () => {
  assert.equal(cookieOptionsFor(true, undefined).secure, false)
  assert.equal(serializeCookie('sid', 'abc', cookieOptionsFor(true, undefined)), 'sid=abc; Path=/; HttpOnly; SameSite=Lax')
})

test('outside development the default cookie is Secure, HttpOnly, Lax and Path=/', () => {
  assert.deepEqual(CookieDefaults, { path: '/', httpOnly: true, secure: true, sameSite: SameSite.Lax })
  assert.deepEqual(cookieOptionsFor(false, undefined), CookieDefaults)
})

test('a value is percent-encoded', () => {
  assert.equal(serializeCookie('x', 'a b;c', {}), 'x=a%20b%3Bc')
})

for (const hostile of ['a\r\nSet-Cookie: evil=1', 'a\nb', 'a;b', 'a=b', 'résumé', 'tab\there']) {
  test(`the value ${JSON.stringify(hostile)} cannot add a header, an attribute or a raw byte`, () => {
    const written = serializeCookie('x', hostile, {})
    assert.match(written, /^x=[A-Za-z0-9%\-_.!~*'()]*$/)
    assert.equal(parseCookieHeader(written).get('x'), hostile)
  })
}

test('a lone surrogate in a value is refused', () => {
  assert.throws(() => serializeCookie('x', '\ud800', {}), CookieError)
})

for (const bad of ['', 'a b', 'a;b', 'a=b', 'a\r\nb', 'a\nb', 'né']) {
  test(`the cookie name ${JSON.stringify(bad)} is refused`, () => {
    assert.throws(() => serializeCookie(bad, 'v', {}), CookieError)
  })
}

for (const bad of ['/a; Secure', '/a\r\nX: y', '/a\nb', '/a\u010d\u010aX', '/\u00e9']) {
  test(`the path ${JSON.stringify(bad)} is refused`, () => {
    assert.throws(() => serializeCookie('x', 'v', { path: bad }), CookieError)
  })
}

test('a path of printable ASCII is accepted', () => {
  assert.equal(serializeCookie('x', 'v', { path: '/a/b-c.d_e~f' }), 'x=v; Path=/a/b-c.d_e~f')
})

for (const bad of ['a.com; Secure', 'a.com\r\nX: y', 'a b.com', '']) {
  test(`the domain ${JSON.stringify(bad)} is refused`, () => {
    assert.throws(() => serializeCookie('x', 'v', { domain: bad }), CookieError)
  })
}

test('an unknown SameSite value is refused', () => {
  assert.throws(() => Reflect.apply(serializeCookie, undefined, ['x', 'v', { sameSite: 'Lax; Secure' }]), CookieError)
})

test('SameSite=None without Secure is refused', () => {
  assert.throws(() => serializeCookie('x', 'v', { sameSite: SameSite.None }), CookieError)
  assert.equal(serializeCookie('x', 'v', { sameSite: SameSite.None, secure: true }), 'x=v; Secure; SameSite=None')
})

for (const bad of [1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
  test(`maxAgeSeconds ${bad} must be a whole number`, () => {
    assert.throws(() => serializeCookie('x', 'v', { maxAgeSeconds: bad }), CookieError)
  })
}
