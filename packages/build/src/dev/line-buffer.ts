import { StringDecoder } from 'node:string_decoder'
import type { Readable } from 'node:stream'
import { CARRIAGE_RETURN, LINE_FEED } from './constants.ts'

type EmitLine = (line: string) => void

function withoutCarriageReturn(line: string): string {
  return line.endsWith(CARRIAGE_RETURN) ? line.slice(0, -CARRIAGE_RETURN.length) : line
}

// One instance per stream: a chunk boundary can fall inside a line or inside a multi-byte character.
export class LineBuffer {
  readonly #decoder = new StringDecoder()
  #rest = ''

  push(chunk: Buffer | string): string[] {
    const text = this.#rest + (typeof chunk === 'string' ? chunk : this.#decoder.write(chunk))
    const lines = text.split(LINE_FEED)
    this.#rest = lines.pop() ?? ''
    return lines.map(withoutCarriageReturn)
  }

  flush(): string[] {
    const rest = withoutCarriageReturn(this.#rest + this.#decoder.end())
    this.#rest = ''
    return rest.length > 0 ? [rest] : []
  }
}

// Returns the flush for the caller to run when the process exits: a stream can outlive, or end before, its process.
export function forwardLines(stream: Readable | null, emit: EmitLine): () => void {
  const buffer = new LineBuffer()
  const flush = (): void => buffer.flush().forEach(emit)
  stream?.on('data', (chunk: Buffer | string) => buffer.push(chunk).forEach(emit))
  stream?.on('end', flush)
  return flush
}
