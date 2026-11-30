/** A result that is ready now, or later. */
export type MaybePromise<T> = T | Promise<T>

/** True for what `await` would wait on: an object or function with a callable `then`, not only a native Promise. */
export function isThenable(value: unknown): value is PromiseLike<unknown> {
  if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return false
  return 'then' in value && typeof value.then === 'function'
}
