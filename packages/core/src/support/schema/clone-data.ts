type Keeps = (value: unknown) => boolean

interface CopyMode {
  readonly keeps: Keeps
  readonly copiesInstances: boolean
  readonly honoursToJSON: boolean
}

const PLAIN_DATA: CopyMode = { keeps: () => true, copiesInstances: false, honoursToJSON: false }
const DEFINED_DATA: CopyMode = { keeps: (value) => value !== undefined, copiesInstances: false, honoursToJSON: false }
const OWNED_DATA: CopyMode = { keeps: () => true, copiesInstances: true, honoursToJSON: true }

const CloneMessage = {
  cycle: 'The value refers to itself, so it cannot be copied'
} as const

type Container = Record<string, unknown>

interface Ancestors {
  has(value: Container): boolean
  add(value: Container): void
  delete(value: Container): void
}

// Only a copy that honours toJSON can meet a value twice on one path, so the other modes track nothing.
const NO_ANCESTORS: Ancestors = { has: () => false, add: () => undefined, delete: () => undefined }

const BOXED_PRIMITIVES: readonly (typeof String | typeof Number | typeof Boolean)[] = [String, Number, Boolean]

function isCopied(value: unknown, prototype: unknown, mode: CopyMode): value is Container {
  if (Array.isArray(value) || prototype === Object.prototype || prototype === null) return true
  if (!mode.copiesInstances) return false
  return !(value instanceof ArrayBuffer || ArrayBuffer.isView(value) || BOXED_PRIMITIVES.some((boxed) => value instanceof boxed))
}

function copyOf<V>(value: V, mode: CopyMode, ancestors: Ancestors): V {
  if (typeof value !== 'object' || value === null) return value
  const prototype = Object.getPrototypeOf(value)
  if (!isCopied(value, prototype, mode)) return value
  if (ancestors.has(value)) throw new TypeError(CloneMessage.cycle)
  ancestors.add(value)
  const copy = mode.honoursToJSON && typeof value.toJSON === 'function'
    ? copiedJson(value, value.toJSON(), mode, ancestors)
    : copiedMembers(value, prototype, mode, ancestors)
  ancestors.delete(value)
  return copy as V
}

// A toJSON that returns the value itself is not asked again; what it returns otherwise is copied like any member, so a field its own toJSON hides stays hidden.
function copiedJson<J>(value: Container, json: J, mode: CopyMode, ancestors: Ancestors): J | Container | unknown[] {
  if (json === value) return copiedMembers(value, Object.getPrototypeOf(value), mode, ancestors)
  return copyOf(json, mode, ancestors)
}

function copiedMembers(value: Container, prototype: unknown, mode: CopyMode, ancestors: Ancestors): Container | unknown[] {
  if (Array.isArray(value)) return value.map((item) => copyOf(item, mode, ancestors))
  const copy: Container = prototype === null ? Object.create(null) : {}
  for (const key of Object.keys(value)) {
    if (!mode.keeps(value[key])) continue
    Object.defineProperty(copy, key, { value: copyOf(value[key], mode, ancestors), enumerable: true, writable: true, configurable: true })
  }
  return copy
}

/** A deep copy of plain data (objects and arrays); other values are returned as they are. */
export function cloneData<V>(value: V): V {
  return copyOf(value, PLAIN_DATA, NO_ANCESTORS)
}

/** A deep copy of plain data without the properties whose value is undefined, which is how JSON sends it. */
export function cloneDefined<V>(value: V): V {
  return copyOf(value, DEFINED_DATA, NO_ANCESTORS)
}

/** A deep copy that also turns class instances into plain objects, so that removing properties from it leaves the original alone. */
export function cloneOwned<V>(value: V): V {
  return copyOf(value, OWNED_DATA, new Set())
}
