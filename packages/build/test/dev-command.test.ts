import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createDevCommand, DEV_USAGE } from '../src/commands/dev-command.ts'
import { DEFAULT_PORT } from '../src/port.ts'
import { PromptCancelledError, NoPrompt, type Prompt } from '../src/commands/prompt.ts'
import type { CliIo } from '../src/commands/command.ts'
import type { SpawnFn } from '../src/dev/ports.ts'
import { ExitCode } from '../src/exit-code.ts'
import { FakeChild } from './helpers/fake-child.ts'
import { FakeClock } from './helpers/fake-clock.ts'
import { FakeSignals } from './helpers/fake-signals.ts'

const CHILD_MAIN = '/kovex/packages/build/src/dev/child-main.ts'
const EXEC_PATH = '/usr/local/bin/node'
const CWD = '/work/app'

// run() awaits the port check before it listens for signals, so a test must wait for the listeners first.
async function interruptOnceListening(signals: FakeSignals): Promise<void> {
  while (signals.listenerCount() === 0) await new Promise((resolve) => setImmediate(resolve))
  signals.emit('SIGINT')
}

function recordingIo(): { io: CliIo; out: string[]; err: string[] } {
  const out: string[] = []
  const err: string[] = []
  return { io: { out: (line) => out.push(line), err: (line) => err.push(line) }, out, err }
}

const ENTRY = `${CWD}/app.ts`

interface HarnessOptions {
  entryExists?: boolean
  takenPorts?: readonly number[]
  confirm?: (question: string) => Promise<boolean>
  prompt?: Prompt
  color?: boolean
  env?: Readonly<Record<string, string | undefined>>
}

function harness(options: HarnessOptions = {}) {
  const spawned: { command: string; args: readonly string[]; env: NodeJS.ProcessEnv | undefined }[] = []
  const children: FakeChild[] = []
  const signals = new FakeSignals()
  const taken = new Set<number>(options.takenPorts ?? [])
  const spawn: SpawnFn = (command, args, spawnOptions) => {
    spawned.push({ command, args, env: spawnOptions?.env })
    const child = new FakeChild({ exitOnKill: true })
    children.push(child)
    return child
  }
  const command = createDevCommand({
    spawn,
    clock: new FakeClock(),
    signals,
    execPath: EXEC_PATH,
    childMain: CHILD_MAIN,
    cwd: CWD,
    exists: () => options.entryExists ?? true,
    isPortFree: async (port) => !taken.has(port),
    prompt: options.prompt ?? (options.confirm ? { confirm: options.confirm } : NoPrompt),
    color: options.color ?? false,
    env: options.env ?? {}
  })
  return { command, spawned, signals }
}

describe('kovex dev', () => {
  test('the child environment is built from the injected env', async () => {
    const { command, spawned, signals } = harness({ env: { FOO: '1' } })
    const done = command.run(['app.ts'], recordingIo().io)
    await interruptOnceListening(signals)
    await done
    assert.equal(spawned[0]?.env?.FOO, '1')
    assert.equal(spawned[0]?.env?.PATH, undefined)
  })

  test('NODE_ENV given in the injected env is kept for the child', async () => {
    const { command, spawned, signals } = harness({ env: { NODE_ENV: 'test' } })
    const done = command.run(['app.ts'], recordingIo().io)
    await interruptOnceListening(signals)
    await done
    assert.equal(spawned[0]?.env?.NODE_ENV, 'test')
  })

  test('with no entry returns Usage and prints its usage', async () => {
    const { command } = harness()
    const { io, err } = recordingIo()
    assert.equal(await command.run([], io), ExitCode.Usage)
    assert.deepEqual(err, [DEV_USAGE])
  })

  test('a second positional is a usage error naming it', async () => {
    const { command, spawned } = harness()
    const { io, err } = recordingIo()
    assert.equal(await command.run(['a.ts', 'b.ts'], io), ExitCode.Usage)
    assert.deepEqual(err, ['Unexpected argument: b.ts', DEV_USAGE])
    assert.deepEqual(spawned, [])
  })

  test('kovex dev with a missing entry exits with usage and spawns nothing', async () => {
    const { command, spawned } = harness({ entryExists: false })
    const { io, err } = recordingIo()
    assert.equal(await command.run(['typo.ts'], io), ExitCode.Usage)
    assert.equal(spawned.length, 0)
    assert.ok(err.some((line) => line.includes(`Entry not found: ${CWD}/typo.ts`)), JSON.stringify(err))
  })

  test('passes the entry, port and typecheck flag to the child command', async () => {
    const { command, spawned, signals } = harness()
    const { io } = recordingIo()
    const running = command.run(['app.ts', '--port', '4100', '--no-typecheck'], io)
    await interruptOnceListening(signals)

    assert.equal(await running, ExitCode.Interrupted)
    assert.equal(spawned[0]?.command, EXEC_PATH)
    assert.deepEqual(spawned[0]?.args, [CHILD_MAIN, '--entry', ENTRY, '--port', '4100', '--no-typecheck'])
  })

  test('a taken port is replaced by the next free one when the user accepts', async () => {
    const asked: string[] = []
    const { command, spawned, signals } = harness({
      takenPorts: [4100],
      confirm: async (question) => { asked.push(question); return true }
    })
    const { io } = recordingIo()
    const running = command.run(['app.ts', '--port', '4100'], io)
    await interruptOnceListening(signals)
    await running

    assert.equal(asked.length, 1)
    assert.ok(asked[0]?.includes('4101'), 'the question names the free port')
    assert.ok(spawned[0]?.args.includes('4101'), 'the child serves on the free port')
  })

  test('a taken port the user declines returns Usage, suggests the free port, and starts nothing', async () => {
    const { command, spawned } = harness({ takenPorts: [4100], confirm: async () => false })
    const { io, err } = recordingIo()
    assert.equal(await command.run(['app.ts', '--port', '4100'], io), ExitCode.Usage)
    assert.equal(spawned.length, 0)
    assert.ok(err.some((line) => line.includes('--port 4101')))
  })

  test('without a terminal a taken port prints the next free port and returns Usage', async () => {
    const { command, spawned } = harness({ takenPorts: [4100] })
    const { io, err } = recordingIo()
    assert.equal(await command.run(['app.ts', '--port', '4100'], io), ExitCode.Usage)
    assert.equal(spawned.length, 0)
    assert.ok(err.some((line) => line.includes('--port 4101')))
  })

  test('the child is told to colour its output only when the terminal is coloured', async () => {
    const coloured = harness({ color: true })
    const running = coloured.command.run(['app.ts'], recordingIo().io)
    await interruptOnceListening(coloured.signals)
    await running
    assert.equal(coloured.spawned[0]?.env?.FORCE_COLOR, '1')

    const plain = harness({ color: false })
    const runningPlain = plain.command.run(['app.ts'], recordingIo().io)
    await interruptOnceListening(plain.signals)
    await runningPlain
    assert.equal(plain.spawned[0]?.env?.FORCE_COLOR, '0')
  })

  test('a free port is used without asking', async () => {
    let asked = false
    const { command, spawned, signals } = harness({ confirm: async () => { asked = true; return true } })
    const { io } = recordingIo()
    const running = command.run(['app.ts', '--port', '4100'], io)
    await interruptOnceListening(signals)
    await running
    assert.equal(asked, false)
    assert.ok(spawned[0]?.args.includes('4100'))
  })

  test('the default port is used when --port is not given, and typecheck stays on', async () => {
    const { command, spawned, signals } = harness()
    const { io } = recordingIo()
    const running = command.run(['app.ts'], io)
    await interruptOnceListening(signals)
    await running

    assert.deepEqual(spawned[0]?.args, [CHILD_MAIN, '--entry', ENTRY, '--port', String(DEFAULT_PORT)])
  })

  test('a non-numeric --port returns Usage and names the value', async () => {
    const { command } = harness()
    const { io, err } = recordingIo()
    assert.equal(await command.run(['app.ts', '--port', 'abc'], io), ExitCode.Usage)
    assert.ok(err.some((line) => line.includes('"abc"')), `expected the bad value in ${JSON.stringify(err)}`)
  })

  test('an out-of-range --port returns Usage', async () => {
    const { command } = harness()
    const { io, err } = recordingIo()
    assert.equal(await command.run(['app.ts', '--port', '70000'], io), ExitCode.Usage)
    assert.ok(err.length > 0)
  })

  test('--docs and --no-docs together return Usage and name both flags', async () => {
    const { command, spawned } = harness()
    const { io, err } = recordingIo()
    assert.equal(await command.run(['app.ts', '--docs', '--no-docs'], io), ExitCode.Usage)
    assert.equal(spawned.length, 0)
    assert.ok(err.some((line) => line.includes('--docs') && line.includes('--no-docs')))
  })

  test('sets NODE_ENV to development and passes KOVEX_DOCS on/off based on --docs or --no-docs', async () => {
    const { command: cmd1, spawned: spawned1, signals: sig1 } = harness()
    const running1 = cmd1.run(['app.ts', '--docs'], recordingIo().io)
    await interruptOnceListening(sig1)
    await running1
    assert.equal(spawned1[0]?.env?.NODE_ENV, 'development')
    assert.equal(spawned1[0]?.env?.KOVEX_DOCS, 'on')

    const { command: cmd2, spawned: spawned2, signals: sig2 } = harness()
    const running2 = cmd2.run(['app.ts', '--no-docs'], recordingIo().io)
    await interruptOnceListening(sig2)
    await running2
    assert.equal(spawned2[0]?.env?.NODE_ENV, 'development')
    assert.equal(spawned2[0]?.env?.KOVEX_DOCS, 'off')
  })
})

describe('kovex dev, cancelled prompt', () => {
  test('a cancelled prompt returns Interrupted and prints nothing, and starts no child', async () => {
    const { command, spawned } = harness({
      takenPorts: [4100],
      prompt: { confirm: async () => { throw new PromptCancelledError('cancelled') } }
    })
    const { io, out, err } = recordingIo()
    assert.equal(await command.run(['app.ts', '--port', '4100'], io), ExitCode.Interrupted)
    assert.equal(spawned.length, 0)
    assert.deepEqual(out, [])
    assert.deepEqual(err, [])
  })
})

describe('kovex dev, child environment for docs', () => {
  test('no docs variable is set when neither --docs nor --no-docs is given', async () => {
    const { command, spawned, signals } = harness()
    const running = command.run(['app.ts'], recordingIo().io)
    await interruptOnceListening(signals)
    await running
    assert.equal(spawned[0]?.env?.KOVEX_DOCS, undefined)
  })
})
