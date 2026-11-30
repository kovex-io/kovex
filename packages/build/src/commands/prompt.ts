// One question to the person at the terminal. Ctrl+C or a closed input is a cancellation, not an error.

export interface Prompt {
  confirm(question: string): Promise<boolean>
}

const PROMPT_CANCELLED_ERROR_NAME = 'PromptCancelledError'

export class PromptCancelledError extends Error {
  constructor(message: string) {
    super(message)
    this.name = PROMPT_CANCELLED_ERROR_NAME
  }
}

// The subset of a readline interface the prompt uses, so a test can stand in for a terminal.
export interface LineReader {
  question(text: string, options: { signal: AbortSignal }): Promise<string>
  on(event: 'SIGINT' | 'close', listener: () => void): void
  close(): void
}

const ANSWER_SUFFIX = ' [Y/n] '
const CANCELLED_MESSAGE = 'the question was cancelled'
const ACCEPT_ANSWERS: readonly string[] = ['', 'y', 'yes']

// Null Object: with no terminal to ask in, every question is declined and the caller explains what to do instead.
export const NoPrompt: Prompt = {
  confirm: async () => false
}

// Enter accepts, so the default answer is yes.
export function createReadlinePrompt(openReader: () => LineReader): Prompt {
  return {
    async confirm(question) {
      const reader = openReader()
      const controller = new AbortController()
      const cancel = () => controller.abort()
      reader.on('SIGINT', cancel)
      reader.on('close', cancel)
      try {
        const answer = await reader.question(`${question}${ANSWER_SUFFIX}`, { signal: controller.signal })
        return ACCEPT_ANSWERS.includes(answer.trim().toLowerCase())
      } catch {
        throw new PromptCancelledError(CANCELLED_MESSAGE)
      } finally {
        reader.close()
      }
    }
  }
}
