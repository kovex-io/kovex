import { timingSafeEqual } from 'node:crypto'

export const MIN_HMAC_SECRET_BYTES = 32

/** Compares two texts in constant time for equal lengths; texts of different length are unequal without comparing. */
export function constantTimeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
