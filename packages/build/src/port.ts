// The one rule for a port given as text, shared by the command line and the generated entry.
export const DEFAULT_PORT = 3000
// Decimal digits only: Number() would also accept '', ' ', hexadecimal and exponents.
export const PORT_PATTERN = /^\d+$/
export const MIN_PORT = 0
export const MAX_PORT = 65535

export function parsePort(text: string): number | undefined {
  const port = PORT_PATTERN.test(text) ? Number(text) : Number.NaN
  return Number.isInteger(port) && port >= MIN_PORT && port <= MAX_PORT ? port : undefined
}
