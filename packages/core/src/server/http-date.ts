import { Duration } from '../support/text/units.ts'

/** The `Date` header value for now. It is formatted once per second, and each server keeps its own cache. */
export function createHttpDate(now: () => number): () => string {
  let cachedSecond = -1
  let cachedDate = ''
  return () => {
    const time = now()
    const second = Math.floor(time / Duration.Second)
    if (second !== cachedSecond) {
      cachedSecond = second
      cachedDate = new Date(time).toUTCString()
    }
    return cachedDate
  }
}
