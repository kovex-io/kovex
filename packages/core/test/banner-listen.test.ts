import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { Environment } from '../src/support/runtime/environment.ts'
import { FORMAT_ENV, JSON_FORMAT } from '../src/support/logging/log-format.ts'

const LOCALHOST = '127.0.0.1'
const ANY_PORT = 0
const PRODUCTION = 'production'

async function listenWith(options: ConstructorParameters<typeof Kovex>[0]): Promise<string[]> {
  const written: string[] = []
  const app = new Kovex({ handleSignals: false, ...options, output: (text: string) => { written.push(text) } })
  await app.listen(ANY_PORT, LOCALHOST)
  await app.close()
  return written
}

describe('the start-up banner on listen', () => {
  test('is written through the injected output', async () => {
    const written = await listenWith({ dev: false })
    assert.ok(written.join('').includes('KOVEX'))
  })

  test('shows development for an app with dev true, even when NODE_ENV says production', async () => {
    const previous = process.env[Environment.Variable]
    process.env[Environment.Variable] = PRODUCTION
    try {
      const written = await listenWith({ dev: true })
      assert.ok(written.join('').includes(Environment.Development))
    } finally {
      if (previous === undefined) delete process.env[Environment.Variable]
      else process.env[Environment.Variable] = previous
    }
  })

  test('banner false writes nothing', async () => {
    const written = await listenWith({ banner: false })
    assert.equal(written.length, 0)
  })
})

describe('the banner never breaks a JSON log stream', () => {
  test('with JSON logs, listen writes no banner text to the output', async () => {
    const previous = process.env[FORMAT_ENV]
    process.env[FORMAT_ENV] = JSON_FORMAT
    try {
      const written = await listenWith({ dev: false })
      assert.equal(written.length, 0)
    } finally {
      if (previous === undefined) delete process.env[FORMAT_ENV]
      else process.env[FORMAT_ENV] = previous
    }
  })
})
