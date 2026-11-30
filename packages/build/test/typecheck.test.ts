import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { createTypecheck, NullTypecheck, ProcessTypecheck, resolveTscBin } from '../src/dev/typecheck.ts'
import type { SpawnFn } from '../src/dev/ports.ts'
import { KILL_SIGNAL, LINE_FEED, TYPECHECK_PREFIX, TYPECHECK_STOP_SIGNAL, TYPECHECK_STOP_TIMEOUT_MS, TSC_RELATIVE_PATH } from '../src/dev/constants.ts'
import { formatClock } from '@kovex/core/internal'
import { FakeChild, type FakeChildOptions } from './helpers/fake-child.ts'
import { FakeClock } from './helpers/fake-clock.ts'

const ROOT = '/work/app'
const TSC = join(ROOT, ...TSC_RELATIVE_PATH)
const LATER_MS = 1000
const MISSING_NOTE = 'TypeScript not found; skipping type checking'
// tsc's own switch; TypeScript 7 colours piped output whenever FORCE_COLOR is set, even to 0, unless it is given.
const PRETTY_FLAG = '--pretty'

function harness(options: FakeChildOptions = {}, color = false) {
  const children: FakeChild[] = []
  const spawnedArgs: (readonly string[])[] = []
  const clock = new FakeClock()
  const written: string[] = []
  const spawn: SpawnFn = (_command, args) => {
    const child = new FakeChild(options)
    children.push(child)
    spawnedArgs.push(args)
    return child
  }
  const runner = new ProcessTypecheck({ bin: TSC, root: ROOT, spawn, write: (line) => written.push(line), clock, color })
  return { runner, children, clock, written, spawnedArgs }
}

function prettyValue(args: readonly string[] | undefined): string | undefined {
  if (args === undefined || !args.includes(PRETTY_FLAG)) return undefined
  return args[args.indexOf(PRETTY_FLAG) + 1]
}

function latest(children: FakeChild[]): FakeChild {
  const child = children.at(-1)
  if (child === undefined) throw new Error('no process was spawned')
  return child
}

describe('ProcessTypecheck spawn failure', () => {
  test('a type checker that cannot be spawned is reported and does not throw', () => {
    const { runner, children, written } = harness()
    runner.start()
    latest(children).emit('error', new Error('spawn tsc ENOENT'))
    assert.ok(written.some((line) => line.includes('type checking could not start: spawn tsc ENOENT')))
  })
})

describe('NullTypecheck', () => {
  test('prints one note on start and nothing on stop', async () => {
    const written: string[] = []
    const runner = new NullTypecheck({ write: (line) => written.push(line), clock: new FakeClock(), note: MISSING_NOTE })
    runner.start()
    runner.start()
    await runner.stop()
    assert.equal(written.length, 1)
    assert.ok((written[0] ?? '').endsWith(`${TYPECHECK_PREFIX} ${MISSING_NOTE}${LINE_FEED}`))
  })
})

describe('createTypecheck', () => {
  test('falls back to the null runner with a note when tsc is missing', () => {
    const written: string[] = []
    const runner = createTypecheck({ root: ROOT, exists: () => false, spawn: () => new FakeChild(), write: (line) => written.push(line), clock: new FakeClock(), color: false })
    runner.start()
    assert.equal(written.length, 1)
    assert.match(written[0] ?? '', /not found/)
  })
})

describe('resolveTscBin', () => {
  test('finds the binary in an ancestor node_modules', () => {
    const ancestorTsc = join('/work', ...TSC_RELATIVE_PATH)
    assert.equal(resolveTscBin(ROOT, (path) => path === ancestorTsc), ancestorTsc)
  })

  test('returns undefined when no ancestor has the binary', () => {
    assert.equal(resolveTscBin(ROOT, () => false), undefined)
  })
})

describe('ProcessTypecheck', () => {
  test('tsc is asked for plain output when colour is off, whatever FORCE_COLOR it inherits', () => {
    const { runner, spawnedArgs } = harness({}, false)
    runner.start()
    assert.equal(prettyValue(spawnedArgs[0]), String(false))
  })

  test('tsc is asked for coloured output when colour is on', () => {
    const { runner, spawnedArgs } = harness({}, true)
    runner.start()
    assert.equal(prettyValue(spawnedArgs[0]), String(true))
  })

  test('each output line carries its own timestamp', () => {
    const { runner, children, clock, written } = harness()
    runner.start()
    const child = latest(children)
    child.stdout.emit('data', Buffer.from('first\n'))
    clock.advance(LATER_MS)
    child.stdout.emit('data', Buffer.from('second\n'))

    assert.ok((written[0] ?? '').startsWith(`${formatClock(0)} ${TYPECHECK_PREFIX} first`))
    assert.ok((written[1] ?? '').startsWith(`${formatClock(1000)} ${TYPECHECK_PREFIX} second`))
  })

  test('stdout and stderr lines are both prefixed with the types label', () => {
    const { runner, children, written } = harness()
    runner.start()
    const child = latest(children)
    child.stdout.emit('data', Buffer.from('out\n'))
    child.stderr.emit('data', Buffer.from('err\n'))

    assert.equal(written.length, 2)
    assert.ok(written.every((line) => line.includes(`${TYPECHECK_PREFIX} `)))
  })

  test('a diagnostic split across chunks is one line, and the tail is written at exit', () => {
    const { runner, children, written } = harness()
    runner.start()
    const child = latest(children)
    child.stdout.emit('data', Buffer.from('app.ts(1,1): err'))
    child.stdout.emit('data', Buffer.from('or TS2322\nFound 1 error.'))
    child.emitExit(1, null)

    const stamped = (text: string) => `${formatClock(0)} ${TYPECHECK_PREFIX} ${text}${LINE_FEED}`
    assert.deepEqual(written, [stamped('app.ts(1,1): error TS2322'), stamped('Found 1 error.')])
  })

  test('stop() sends SIGTERM and resolves when the process exits', async () => {
    const { runner, children } = harness({ exitOnKill: true })
    runner.start()
    await runner.stop()
    assert.deepEqual(latest(children).signals, ['SIGTERM'])
  })

  test('stop() kills a tsc that ignores the stop signal', async () => {
    const { runner, children, clock } = harness({ exitOnlyOn: KILL_SIGNAL })
    runner.start()
    const stopping = runner.stop()
    clock.advance(TYPECHECK_STOP_TIMEOUT_MS)
    await stopping
    assert.deepEqual(latest(children).signals, [TYPECHECK_STOP_SIGNAL, KILL_SIGNAL])
  })

  test('stop() after tsc has exited on its own resolves without a signal', async () => {
    const { runner, children } = harness()
    runner.start()
    latest(children).emitExit(null, 'SIGINT')
    await runner.stop()
    assert.deepEqual(latest(children).signals, [])
  })

  test('stop() before start() does nothing', async () => {
    const { runner, children } = harness()
    await runner.stop()
    assert.equal(children.length, 0)
  })
})
