import { randomUUID } from 'node:crypto'

export const MAX_REQUEST_ID_LENGTH = 64

const SAFE_REQUEST_ID = new RegExp(`^[A-Za-z0-9._-]{1,${MAX_REQUEST_ID_LENGTH}}$`)

export function resolveRequestId(incoming: string | undefined, generate: () => string = randomUUID): string {
  return incoming !== undefined && SAFE_REQUEST_ID.test(incoming) ? incoming : generate()
}
