import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ConfigError, defineConfig, t } from '../src/index.ts'

const SECRET = 'hunter2-super-secret'

const schema = t.Object({
  PORT: t.Integer(),
  DATABASE_URL: t.String(),
  DEBUG: t.Boolean({ default: false }),
  REGION: t.String({ default: 'eu-west-1' })
})

test('a valid environment returns a typed, coerced object', () => {
  const config = defineConfig(schema, { PORT: '8080', DATABASE_URL: 'postgres://db', DEBUG: 'true', UNRELATED: 'x' })
  const port: number = config.PORT
  assert.equal(port, 8080)
  assert.equal(config.DEBUG, true)
  assert.equal(config.DATABASE_URL, 'postgres://db')
})

test('defaults declared in the schema apply', () => {
  const config = defineConfig(schema, { PORT: '1', DATABASE_URL: 'x' })
  assert.equal(config.REGION, 'eu-west-1')
  assert.equal(config.DEBUG, false)
})

test('a missing key and a non-numeric port appear in one error', () => {
  assert.throws(
    () => defineConfig(schema, { PORT: 'abc' }),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError)
      assert.match(error.message, /PORT/)
      assert.match(error.message, /DATABASE_URL/)
      return true
    }
  )
})

test('the error never contains a supplied value', () => {
  assert.throws(
    () => defineConfig(schema, { PORT: SECRET, DATABASE_URL: SECRET }),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError)
      assert.ok(!error.message.includes(SECRET))
      assert.ok(!JSON.stringify(error.failures).includes(SECRET))
      return true
    }
  )
})

test('every bad key appears in the one error, beyond the default error cap', () => {
  const keys = Array.from({ length: 12 }, (_, index) => `KEY_${index}`)
  const wide = t.Object(Object.fromEntries(keys.map((key, index) => [key, index % 2 === 0 ? t.Integer() : t.String()])))
  assert.throws(
    () => defineConfig(wide, { KEY_0: 'abc', KEY_2: 'abc' }),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError)
      assert.deepEqual(error.failures.map((failure) => failure.key).sort(), [...keys].sort())
      return true
    }
  )
})

test('a union-typed key is reported exactly once', () => {
  const unionSchema = t.Object({ MODE: t.Union([t.Integer(), t.Boolean(), t.Literal('auto')]) })
  assert.throws(
    () => defineConfig(unionSchema, { MODE: SECRET }),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError)
      assert.equal(error.failures.filter((failure) => failure.key === 'MODE').length, 1)
      assert.equal(error.failures.length, 1)
      return true
    }
  )
})

test('a failing value never appears in the message or in failures', () => {
  const choice = t.Object({ PORT: t.Integer(), MODE: t.Union([t.Literal('a'), t.Literal('b')]) })
  const leakedPort = 'secret-port-value'
  const leakedMode = 'secret-mode-value'
  assert.throws(
    () => defineConfig(choice, { PORT: leakedPort, MODE: leakedMode }),
    (error: unknown) => {
      assert.ok(error instanceof ConfigError)
      assert.equal(error.failures.length, 2)
      const text = JSON.stringify([error.message, error.failures])
      assert.ok(!text.includes(leakedPort) && !text.includes(leakedMode))
      return true
    }
  )
})
