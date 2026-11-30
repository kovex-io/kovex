// Append-only process output. A mark is a position: a wait that starts at a mark ignores everything before it.
export type OutputMark = number & { readonly __brand: 'OutputMark' }

export class OutputLog {
  #text = ''

  append(text: string): void {
    this.#text += text
  }

  get text(): string {
    return this.#text
  }

  mark(): OutputMark {
    return this.#text.length as OutputMark
  }

  since(mark: OutputMark): string {
    return this.#text.slice(mark)
  }
}
