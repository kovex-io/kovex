import { Encoding } from '../support/text/encoding.ts'

export class ByteInput {
  readonly #bytes: Buffer
  #position = 0

  constructor(bytes: Buffer) {
    this.#bytes = bytes
  }

  get position(): number {
    return this.#position
  }

  get remaining(): number {
    return this.#bytes.length - this.#position
  }

  get isExhausted(): boolean {
    return this.remaining === 0
  }

  peek(ahead = 0): number | undefined {
    return this.#bytes[this.#position + ahead]
  }

  indexOf(pattern: Buffer): number {
    return this.#bytes.indexOf(pattern, this.#position)
  }

  readText(endIndex: number): string {
    return this.#bytes.toString(Encoding.Latin1, this.#position, endIndex)
  }

  take(maxBytes: number): Buffer {
    const end = Math.min(this.#position + maxBytes, this.#bytes.length)
    const taken = this.#bytes.subarray(this.#position, end)
    this.#position = end
    return taken
  }

  skip(count: number): void {
    this.#position += count
  }

  skipTo(index: number): void {
    this.#position = index
  }

  leftover(): Buffer {
    return Buffer.from(this.#bytes.subarray(this.#position))
  }
}
