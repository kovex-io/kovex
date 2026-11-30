import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createWatcher } from '../src/dev/watcher.ts'
import type { WatchEvent, WatchFn } from '../src/dev/ports.ts'
import { FakeClock } from './helpers/fake-clock.ts'
import { nodeWatch, systemClock } from '../src/dev/system.ts'

const ROOT = resolve('/project')
const DEBOUNCE_MS = 30
const POLL_MS = 10
const REAL_TIMEOUT_MS = 10000

class FakeWatch {
  #listener: ((event: WatchEvent) => void) | undefined
  #onError: ((error: Error) => void) | undefined
  readonly watch: WatchFn = (_root, listener, onError) => {
    this.#listener = listener
    this.#onError = onError
    return { close: () => { this.#listener = undefined } }
  }

  fail(error: Error): void {
    this.#onError?.(error)
  }

  emit(filename: string): void {
    this.#listener?.({ eventType: 'rename', filename })
  }
}

function setup(): { events: string[][]; fake: FakeWatch; clock: FakeClock; close: () => void; watcher: ReturnType<typeof createWatcher> } {
  const events: string[][] = []
  const fake = new FakeWatch()
  const clock = new FakeClock()
  const watcher = createWatcher({ root: ROOT, debounceMs: DEBOUNCE_MS, watch: fake.watch, clock, onError: () => {} })
  watcher.on((paths) => events.push([...paths]))
  return { events, fake, clock, close: () => watcher.close(), watcher }
}

describe('createWatcher with a fake watch', () => {
  test('events inside one debounce window emit one batch of unique paths', () => {
    const { events, fake, clock, close } = setup()
    for (let i = 0; i < 5; i++) fake.emit(`file${i}.ts`)
    fake.emit('file0.ts')
    clock.advance(DEBOUNCE_MS)
    close()

    assert.equal(events.length, 1)
    assert.deepEqual(events[0], ['file0.ts', 'file1.ts', 'file2.ts', 'file3.ts', 'file4.ts'].map((f) => join(ROOT, f)))
  })

  test('ignored directories never emit', () => {
    const { events, fake, clock, close } = setup()
    fake.emit('node_modules/pkg/index.ts')
    fake.emit('src/watched.ts')
    clock.advance(DEBOUNCE_MS)
    close()

    assert.deepEqual(events, [[join(ROOT, 'src/watched.ts')]])
  })

  test('a file named like the project directory is reported, even when it is deleted', () => {
    const { events, fake, clock, close } = setup()
    const projectBase = ROOT.split('/').pop() ?? ''
    fake.emit(projectBase)
    clock.advance(DEBOUNCE_MS)
    close()

    assert.deepEqual(events, [[join(ROOT, projectBase)]])
  })

  test('a burst after the debounce window starts a second batch', () => {
    const { events, fake, clock, close } = setup()
    fake.emit('first.ts')
    clock.advance(DEBOUNCE_MS)
    fake.emit('second.ts')
    clock.advance(DEBOUNCE_MS)
    close()

    assert.equal(events.length, 2)
    assert.deepEqual(events[1], [join(ROOT, 'second.ts')])
  })

  test('close cancels the pending batch and delivers nothing afterwards', () => {
    const { events, fake, clock, close } = setup()
    fake.emit('pending.ts')
    close()
    clock.advance(DEBOUNCE_MS)
    fake.emit('after-close.ts')
    clock.advance(DEBOUNCE_MS)

    assert.deepEqual(events, [])
  })

  test('empty and root-only events are ignored', () => {
    const { events, fake, clock, close } = setup()
    fake.emit('')
    fake.emit('.')
    clock.advance(DEBOUNCE_MS)
    close()

    assert.deepEqual(events, [])
  })
})

describe('createWatcher errors', () => {
  test('an error from the file watcher reaches onError', () => {
    const errors: string[] = []
    const fake = new FakeWatch()
    const watcher = createWatcher({ root: ROOT, debounceMs: DEBOUNCE_MS, watch: fake.watch, clock: new FakeClock(), onError: (error) => errors.push(error.message) })
    fake.fail(new Error('watch EPERM'))
    watcher.close()
    assert.deepEqual(errors, ['watch EPERM'])
  })
})

describe('createWatcher with the real file system', () => {
  test('a file written under the root is reported', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kovex-watcher-'))
    const events: string[][] = []
    const watcher = createWatcher({ root: dir, debounceMs: DEBOUNCE_MS, watch: nodeWatch, clock: systemClock, onError: () => {} })
    try {
      watcher.on((paths) => events.push([...paths]))
      await writeFile(join(dir, 'real.ts'), 'export const x = 1\n')
      const deadline = Date.now() + REAL_TIMEOUT_MS
      while (!events.flat().some((p) => p.endsWith('real.ts'))) {
        if (Date.now() > deadline) assert.fail(`no event for real.ts; got ${JSON.stringify(events)}`)
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      }
    } finally {
      watcher.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
