import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createReadlinePrompt, NoPrompt, PromptCancelledError, type LineReader } from '../src/commands/prompt.ts'

type Listener = () => void

// A terminal that answers when `answer` is set, and otherwise waits until its question is aborted.
function fakeReader(answer?: string): { reader: LineReader; fire(event: 'SIGINT' | 'close'): void } {
  const listeners = new Map<string, Listener>()
  const reader: LineReader = {
    question(_text, options) {
      if (answer !== undefined) return Promise.resolve(answer)
      return new Promise((_resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(new Error('aborted by the terminal')))
      })
    },
    on(event, listener) {
      listeners.set(event, listener)
    },
    close() {}
  }
  return {
    reader,
    fire(event) {
      listeners.get(event)?.()
    }
  }
}

describe('the readline prompt', () => {
  test('Enter accepts', async () => {
    const { reader } = fakeReader('')
    assert.equal(await createReadlinePrompt(() => reader).confirm('Use 3001?'), true)
  })

  test('y accepts and n declines', async () => {
    assert.equal(await createReadlinePrompt(() => fakeReader('y').reader).confirm('Use 3001?'), true)
    assert.equal(await createReadlinePrompt(() => fakeReader('n').reader).confirm('Use 3001?'), false)
  })

  test('no declines', async () => {
    assert.equal(await createReadlinePrompt(() => fakeReader('no').reader).confirm('Use 3001?'), false)
  })

  test('nope declines', async () => {
    assert.equal(await createReadlinePrompt(() => fakeReader('nope').reader).confirm('Use 3001?'), false)
  })

  test('yes in any case, and an empty answer, accept', async () => {
    assert.equal(await createReadlinePrompt(() => fakeReader(' YES ').reader).confirm('Use 3001?'), true)
    assert.equal(await createReadlinePrompt(() => fakeReader('   ').reader).confirm('Use 3001?'), true)
  })

  test('Ctrl+C at the question rejects with PromptCancelledError', async () => {
    const { reader, fire } = fakeReader()
    const pending = createReadlinePrompt(() => reader).confirm('Use 3001?')
    fire('SIGINT')
    await assert.rejects(pending, PromptCancelledError)
  })

  test('the terminal closing before an answer rejects with PromptCancelledError', async () => {
    const { reader, fire } = fakeReader()
    const pending = createReadlinePrompt(() => reader).confirm('Use 3001?')
    fire('close')
    await assert.rejects(pending, PromptCancelledError)
  })
})

describe('the null prompt', () => {
  test('declines without asking', async () => {
    assert.equal(await NoPrompt.confirm('Use 3001?'), false)
  })
})

test('PromptCancelledError names itself, so logs do not show a bare Error', () => {
  assert.equal(new PromptCancelledError('cancelled').name, 'PromptCancelledError')
})
