import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { Kovex } from '../src/app/app.ts'
import { createContainerProbe, DOCKER_MARKER_PATH, KUBERNETES_HOST_VARIABLE } from '../src/support/runtime/container.ts'
import { LogEvent } from '../src/support/logging/log-event.ts'
import type { Logger } from '../src/support/logging/logger.ts'

const LOOPBACK = '127.0.0.1'
const ANY_ADDRESS = '0.0.0.0'
const ANY_PORT = 0
const CLUSTER_HOST = '10.0.0.1'

const never = (): boolean => false

describe('createContainerProbe', () => {
  test('is true when the Docker marker file exists', () => {
    const probe = createContainerProbe({}, (path) => path === DOCKER_MARKER_PATH)
    assert.equal(probe.isContainer(), true)
  })

  test('is true when the Kubernetes host variable is set', () => {
    assert.equal(createContainerProbe({ [KUBERNETES_HOST_VARIABLE]: CLUSTER_HOST }, never).isContainer(), true)
  })

  test('is false otherwise', () => {
    assert.equal(createContainerProbe({}, never).isContainer(), false)
  })
})

interface Warning { msg: string; fields: Record<string, unknown> | undefined }

function recordingLogger(warnings: Warning[]): Logger {
  const logger: Logger = {
    debug: () => {},
    info: () => {},
    warn: (msg, fields) => { warnings.push({ msg, fields }) },
    error: () => {},
    child: () => logger
  }
  return logger
}

async function listenOn(host: string, inContainer: boolean): Promise<Warning[]> {
  const warnings: Warning[] = []
  const containerProbe = { isContainer: () => inContainer }
  const app = new Kovex({ logger: recordingLogger(warnings), containerProbe, handleSignals: false, banner: false })
  await app.listen(ANY_PORT, host)
  await app.close()
  return warnings
}

describe('listening on loopback inside a container', () => {
  test('logs exactly one warning that names the host', async () => {
    const warnings = await listenOn(LOOPBACK, true)
    assert.equal(warnings.length, 1)
    assert.equal(warnings[0]?.msg, LogEvent.LoopbackInContainer)
    assert.equal(warnings[0]?.fields?.['host'], LOOPBACK)
  })

  test('logs nothing for an any-address host', async () => {
    assert.deepEqual(await listenOn(ANY_ADDRESS, true), [])
  })

  test('logs nothing outside a container', async () => {
    assert.deepEqual(await listenOn(LOOPBACK, false), [])
  })
})
