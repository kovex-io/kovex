import { BodyBufferDefaults } from './defaults.ts'

/** The body of a request that sent no bytes. It has no bytes to change, so every such request shares it. */
export const EMPTY_BODY: Buffer = Buffer.alloc(0)

// A socket chunk is a view into memory the socket owns, and a body kept as many such views pins one object per TCP segment.
// Each chunk is copied into storage this buffer owns. A declared length is a client's claim, not bytes received, so storage
// is sized from the bytes that arrived: the smallest size class that holds them, never past the declared length or `maxBytes`.
export class BodyBuffer {
  readonly #maxBytes: number
  readonly #ceiling: number
  #storage: Buffer = EMPTY_BODY
  #size = 0
  #allocations = 0

  constructor(maxBytes: number, declaredLength: number | undefined) {
    this.#maxBytes = maxBytes
    this.#ceiling = Math.min(declaredLength ?? maxBytes, maxBytes)
  }

  get size(): number {
    return this.#size
  }

  /** How many times storage was allocated for this body. */
  get allocations(): number {
    return this.#allocations
  }

  /** Bytes of storage held now. */
  get capacity(): number {
    return this.#storage.length
  }

  /** Copies the chunk in; false, with nothing kept, once the body would pass `maxBytes`. Throws when storage cannot be allocated. */
  append(chunk: Buffer): boolean {
    const needed = this.#size + chunk.length
    if (needed > this.#maxBytes) return false
    if (needed > this.#storage.length) this.#grow(needed)
    chunk.copy(this.#storage, this.#size)
    this.#size = needed
    return true
  }

  /** The bytes appended, in storage of exactly their length; spare room of a grown buffer never leaves it. */
  take(): Buffer {
    if (this.#size === this.#storage.length) return this.#storage
    // Not Buffer.copyBytesFrom: Node 24 serves it from the shared pool, so a small body would pin a 64 KiB slab.
    const exact = Buffer.allocUnsafeSlow(this.#size)
    this.#storage.copy(exact, 0, 0, this.#size)
    return exact
  }

  // Bytes past the declared length only arrive when the framing allowed them, so they are kept rather than cut at the ceiling.
  #grow(needed: number): void {
    const grown = Buffer.allocUnsafe(Math.max(needed, Math.min(this.#sizeClassFor(needed), this.#ceiling)))
    this.#storage.copy(grown, 0, 0, this.#size)
    this.#storage = grown
    this.#allocations += 1
  }

  // Below the ceiling each class at least doubles the storage it replaces, so a body of n bytes is allocated about log2(n) times.
  #sizeClassFor(needed: number): number {
    let size = Math.max(this.#storage.length, BodyBufferDefaults.minimumBytes)
    while (size < needed) size *= BodyBufferDefaults.growthFactor
    return size
  }
}
