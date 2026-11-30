import type { BodyLimitFor } from '../http/transport.ts'
import { ByteInput } from './byte-input.ts'
import { ParserDefaults } from '../http/defaults.ts'
import type { ParserLimits } from './limits.ts'
import {
  HeadState, NEED_MORE_BYTES, type ParserContext, type ParserEvents, type ParserState
} from './parser-states.ts'

export { HttpParseError } from './parse-error.ts'
export type { ParserLimits } from './limits.ts'
export type { ParserEvents } from './parser-states.ts'

export class HttpParser {
  readonly #headState: HeadState
  #state: ParserState
  #carriedOverBytes: Buffer | null = null
  #messageOpen = false
  #dead = false

  constructor(events: ParserEvents, limits: Partial<ParserLimits> = {}, bodyLimitFor?: BodyLimitFor) {
    const context: ParserContext = {
      limits: { ...ParserDefaults, ...limits },
      bodyLimitFor,
      events: this.#trackOpenMessage(events),
      nextMessage: () => this.#headState
    }
    this.#headState = new HeadState(context)
    this.#state = this.#headState
  }

  get inMessage(): boolean {
    const hasPartialInput = this.#carriedOverBytes !== null && this.#carriedOverBytes.length > 0
    return this.#dead || this.#messageOpen || hasPartialInput
  }

  get dead(): boolean {
    return this.#dead
  }

  push(chunk: Buffer): void {
    if (this.#dead) return
    try {
      this.#consume(chunk)
    } catch (error) {
      this.#dead = true
      this.#carriedOverBytes = null
      throw error
    }
  }

  #trackOpenMessage(events: ParserEvents): ParserEvents {
    return {
      onHead: (head, framing) => {
        this.#messageOpen = head.hasBody
        events.onHead(head, framing)
      },
      onBody: (chunk) => events.onBody(chunk),
      onEnd: () => {
        this.#messageOpen = false
        events.onEnd()
      }
    }
  }

  #consume(chunk: Buffer): void {
    const input = new ByteInput(this.#carriedOverBytes === null ? chunk : Buffer.concat([this.#carriedOverBytes, chunk]))
    this.#carriedOverBytes = null
    while (!input.isExhausted) {
      const next = this.#state.advance(input)
      if (next === NEED_MORE_BYTES) {
        this.#carriedOverBytes = input.leftover()
        return
      }
      this.#state = next
    }
  }
}
