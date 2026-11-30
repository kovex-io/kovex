// Narrowing helpers for tests: each proves a value's shape or fails the test, so no test needs a cast or `!`.
import assert from 'node:assert/strict'

const ABSENT = 'the value is absent'
const NOT_A_RECORD = 'the value is not an object'
const NOT_A_LIST = 'the value is not an array'

export function present<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) assert.fail(ABSENT)
  return value
}

export const first = <T>(items: readonly T[]): T => present(items[0])

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function record(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) assert.fail(NOT_A_RECORD)
  return value
}

export function records(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) assert.fail(NOT_A_LIST)
  return value.map(record)
}

/** The JSON body of a response, proven to be an object. */
export async function jsonOf(response: Pick<Response, 'json'>): Promise<Record<string, unknown>> {
  return record(await response.json())
}

const NOT_TEXT = 'the value is not a string'

export function text(value: unknown): string {
  if (typeof value !== 'string') assert.fail(NOT_TEXT)
  return value
}

const NO_TCP_ADDRESS = 'the server has no TCP address'

/** The port a `net.Server` is listening on. */
export function portOf(server: { address(): { port: number } | string | null }): number {
  const address = server.address()
  if (address === null || typeof address === 'string') assert.fail(NO_TCP_ADDRESS)
  return address.port
}

/**
 * Hands a value over under a type it does not have, for a test that proves a runtime check refuses it.
 * The one deliberate cast in the tests; a fake that should satisfy its interface must implement it instead.
 */
export function ofWrongType<T>(value: unknown): T {
  return value as T
}
