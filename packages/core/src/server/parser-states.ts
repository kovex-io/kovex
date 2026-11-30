import { CharCode } from '../support/text/char-code.ts'
import { Radix } from '../support/text/units.ts'
import type { ByteInput } from './byte-input.ts'
import { ParserDefaults } from '../http/defaults.ts'
import { BodyFramingKind, parseRequestHead, validateTrailerField, type BodyFraming } from './head-parser.ts'
import type { ParserLimits } from './limits.ts'
import { parseError } from './parse-error.ts'
import { LineBreak } from '../http/protocol.ts'
import type { BodyLimitFor, RequestHead } from '../http/transport.ts'

export interface ParserEvents {
  onHead(head: RequestHead, framing: BodyFraming): void
  onBody(chunk: Buffer): void
  onEnd(): void
}

export const NEED_MORE_BYTES: unique symbol = Symbol('need-more-bytes')

export type StateResult = ParserState | typeof NEED_MORE_BYTES

export interface ParserState {
  advance(input: ByteInput): StateResult
}

export interface ParserContext {
  readonly limits: ParserLimits
  readonly events: ParserEvents
  readonly bodyLimitFor: BodyLimitFor | undefined
  nextMessage(): ParserState
}

const CHUNK_EXTENSION_SEPARATOR = ';'
const CHUNK_LINE_CHARACTERS = /^[\t\x20-\x7e]*$/
const CHUNK_SIZE = new RegExp(`^[0-9a-fA-F]{1,${ParserDefaults.maxChunkSizeHexDigits}}$`)
const NO_BYTES_YET = 0
const LAST_CHUNK_SIZE = 0

export class HeadState implements ParserState {
  readonly #context: ParserContext
  #mayStartWithStrayLineBreak = true

  constructor(context: ParserContext) {
    this.#context = context
  }

  advance(input: ByteInput): StateResult {
    if (this.#mayStartWithStrayLineBreak && input.peek() === CharCode.CarriageReturn) {
      return this.#skipStrayLineBreak(input)
    }
    const headEnd = input.indexOf(LineBreak.EndOfHead)
    if (headEnd === -1) return this.#waitForRestOfHead(input)
    this.#rejectOversizedHead(headEnd - input.position + LineBreak.EndOfHead.length)
    return this.#startMessage(input, headEnd)
  }

  #skipStrayLineBreak(input: ByteInput): StateResult {
    if (input.remaining < LineBreak.Crlf.length) return NEED_MORE_BYTES
    this.#mayStartWithStrayLineBreak = false
    if (input.peek(1) === CharCode.LineFeed) input.skip(LineBreak.Crlf.length)
    return this
  }

  #waitForRestOfHead(input: ByteInput): StateResult {
    this.#rejectOversizedHead(input.remaining)
    return NEED_MORE_BYTES
  }

  #rejectOversizedHead(headBytes: number): void {
    if (headBytes > this.#context.limits.maxHeaderBytes) throw parseError.headerSectionTooLarge()
  }

  #startMessage(input: ByteInput, headEnd: number): StateResult {
    const { head, framing } = parseRequestHead(input.readText(headEnd), this.#context.limits, this.#context.bodyLimitFor)
    input.skipTo(headEnd + LineBreak.EndOfHead.length)
    this.#mayStartWithStrayLineBreak = true
    this.#context.events.onHead(head, framing)
    if (framing.kind === BodyFramingKind.Fixed) return new FixedBodyState(this.#context, framing.length)
    if (framing.kind === BodyFramingKind.Chunked) return new ChunkSizeState(this.#context, framing.bodyLimit, NO_BYTES_YET)
    this.#context.events.onEnd()
    return this
  }
}

export class FixedBodyState implements ParserState {
  readonly #context: ParserContext
  #bytesLeft: number

  constructor(context: ParserContext, length: number) {
    this.#context = context
    this.#bytesLeft = length
  }

  advance(input: ByteInput): StateResult {
    const chunk = input.take(this.#bytesLeft)
    this.#context.events.onBody(chunk)
    this.#bytesLeft -= chunk.length
    if (this.#bytesLeft > 0) return this
    this.#context.events.onEnd()
    return this.#context.nextMessage()
  }
}

export class ChunkSizeState implements ParserState {
  readonly #context: ParserContext
  readonly #bodyLimit: number
  readonly #bodyBytesSoFar: number

  constructor(context: ParserContext, bodyLimit: number, bodyBytesSoFar: number) {
    this.#context = context
    this.#bodyLimit = bodyLimit
    this.#bodyBytesSoFar = bodyBytesSoFar
  }

  advance(input: ByteInput): StateResult {
    const lineEnd = input.indexOf(LineBreak.Crlf)
    if (lineEnd === -1) return this.#waitForRestOfLine(input)
    if (lineEnd - input.position > ParserDefaults.maxChunkLineBytes) throw parseError.chunkLineTooLong()
    const size = parseChunkSize(input.readText(lineEnd))
    input.skipTo(lineEnd + LineBreak.Crlf.length)
    return size === LAST_CHUNK_SIZE ? new TrailerState(this.#context) : this.#startChunk(size)
  }

  #waitForRestOfLine(input: ByteInput): StateResult {
    if (input.remaining > ParserDefaults.maxChunkLineBytes) throw parseError.chunkLineTooLong()
    return NEED_MORE_BYTES
  }

  #startChunk(size: number): StateResult {
    const bodyBytes = this.#bodyBytesSoFar + size
    if (bodyBytes > this.#bodyLimit) throw parseError.bodyTooLarge()
    return new ChunkDataState(this.#context, this.#bodyLimit, size, bodyBytes)
  }
}

export class ChunkDataState implements ParserState {
  readonly #context: ParserContext
  readonly #bodyLimit: number
  readonly #bodyBytes: number
  #bytesLeft: number

  constructor(context: ParserContext, bodyLimit: number, chunkSize: number, bodyBytes: number) {
    this.#context = context
    this.#bodyLimit = bodyLimit
    this.#bytesLeft = chunkSize
    this.#bodyBytes = bodyBytes
  }

  advance(input: ByteInput): StateResult {
    const chunk = input.take(this.#bytesLeft)
    this.#context.events.onBody(chunk)
    this.#bytesLeft -= chunk.length
    return this.#bytesLeft > 0 ? this : new ChunkTerminatorState(this.#context, this.#bodyLimit, this.#bodyBytes)
  }
}

export class ChunkTerminatorState implements ParserState {
  readonly #context: ParserContext
  readonly #bodyLimit: number
  readonly #bodyBytes: number

  constructor(context: ParserContext, bodyLimit: number, bodyBytes: number) {
    this.#context = context
    this.#bodyLimit = bodyLimit
    this.#bodyBytes = bodyBytes
  }

  advance(input: ByteInput): StateResult {
    if (input.remaining < LineBreak.Crlf.length) return NEED_MORE_BYTES
    const isLineBreak = input.peek() === CharCode.CarriageReturn && input.peek(1) === CharCode.LineFeed
    if (!isLineBreak) throw parseError.badRequest('Malformed chunk terminator')
    input.skip(LineBreak.Crlf.length)
    return new ChunkSizeState(this.#context, this.#bodyLimit, this.#bodyBytes)
  }
}

export class TrailerState implements ParserState {
  readonly #context: ParserContext
  #trailerBytes = NO_BYTES_YET

  constructor(context: ParserContext) {
    this.#context = context
  }

  advance(input: ByteInput): StateResult {
    const lineEnd = input.indexOf(LineBreak.Crlf)
    if (lineEnd === -1) return this.#waitForRestOfLine(input)
    if (lineEnd === input.position) return this.#finishMessage(input)
    this.#trailerBytes += lineEnd - input.position + LineBreak.Crlf.length
    this.#rejectOversizedTrailers(this.#trailerBytes)
    validateTrailerField(input.readText(lineEnd))
    input.skipTo(lineEnd + LineBreak.Crlf.length)
    return this
  }

  #waitForRestOfLine(input: ByteInput): StateResult {
    this.#rejectOversizedTrailers(this.#trailerBytes + input.remaining)
    return NEED_MORE_BYTES
  }

  #rejectOversizedTrailers(bytes: number): void {
    if (bytes > this.#context.limits.maxHeaderBytes) throw parseError.trailersTooLarge()
  }

  #finishMessage(input: ByteInput): StateResult {
    input.skip(LineBreak.Crlf.length)
    this.#context.events.onEnd()
    return this.#context.nextMessage()
  }
}

function parseChunkSize(line: string): number {
  if (!CHUNK_LINE_CHARACTERS.test(line)) throw parseError.badRequest('Invalid character in chunk header')
  const extensionStart = line.indexOf(CHUNK_EXTENSION_SEPARATOR)
  const sizeText = extensionStart === -1 ? line : line.slice(0, extensionStart)
  if (!CHUNK_SIZE.test(sizeText)) throw parseError.badRequest('Invalid chunk size')
  return parseInt(sizeText, Radix.Hex)
}
