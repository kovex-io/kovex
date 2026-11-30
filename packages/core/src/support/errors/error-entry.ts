import { HttpError } from './errors.ts'
import { isErrorStatus } from '../http/status.ts'

/** An exception class an error entry matches by `instanceof`. */
export type ErrorClass = abstract new (...args: never[]) => Error

/** Maps exception classes to an HTTP status. An entry without `when` only declares that the status can be sent. */
export interface ErrorEntry {
  readonly status: number
  readonly when?: ErrorClass | readonly ErrorClass[]
  readonly code?: string
  /** Sent instead of the exception's own message. */
  readonly message?: string
  /** Shown in the API document. */
  readonly description?: string
}

export const ERRORS_KEY = 'errors'
const NO_ENTRIES: readonly ErrorEntry[] = []

const ErrorEntryMessage = {
  notAList: (where: string) => `${where}: "${ERRORS_KEY}" must be a list of error entries`,
  statusOutOfRange: (where: string, status: number) => `${where}: error entry status ${status} is not between 400 and 599`,
  namesHttpError: (where: string, status: number) =>
    `${where}: error entry for status ${status} names HttpError or a subclass in "when"; framework and plugin errors keep their status`
} as const

function classesOf(entry: ErrorEntry): readonly ErrorClass[] {
  if (entry.when === undefined) return []
  return typeof entry.when === 'function' ? [entry.when] : entry.when
}

const matches = (err: Error, entry: ErrorEntry): boolean => classesOf(entry).some((cls) => err instanceof cls)

/** The first entry whose `when` matches, route entries before app entries. An HttpError keeps its own status, so it matches none. */
export function matchErrorEntry(err: unknown, routeEntries: readonly ErrorEntry[], appEntries: readonly ErrorEntry[]): ErrorEntry | undefined {
  if (!(err instanceof Error) || err instanceof HttpError) return undefined
  return routeEntries.find((entry) => matches(err, entry)) ?? appEntries.find((entry) => matches(err, entry))
}

function isEntry(value: unknown): value is ErrorEntry {
  return typeof value === 'object' && value !== null && 'status' in value && typeof value.status === 'number'
}

function isEntryList(value: unknown): value is readonly ErrorEntry[] {
  return Array.isArray(value) && value.every(isEntry)
}

/** The `errors` list stored in a route's metadata; an absent or malformed value is an empty list. */
export function errorEntriesOf(meta: Readonly<Record<string, unknown>> | undefined): readonly ErrorEntry[] {
  const entries = meta?.[ERRORS_KEY]
  return isEntryList(entries) ? entries : NO_ENTRIES
}

const isHttpErrorClass = (cls: ErrorClass): boolean => cls === HttpError || cls.prototype instanceof HttpError

/** Refuses a status outside 400 to 599, a `when` that names HttpError or a subclass, and a value that is not a list of entries. */
export function assertErrorEntries(entries: unknown, where: string): asserts entries is readonly ErrorEntry[] {
  if (!isEntryList(entries)) throw new TypeError(ErrorEntryMessage.notAList(where))
  for (const entry of entries) {
    if (!Number.isInteger(entry.status) || !isErrorStatus(entry.status)) {
      throw new TypeError(ErrorEntryMessage.statusOutOfRange(where, entry.status))
    }
    if (classesOf(entry).some(isHttpErrorClass)) throw new TypeError(ErrorEntryMessage.namesHttpError(where, entry.status))
  }
}
