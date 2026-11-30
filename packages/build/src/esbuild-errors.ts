// esbuild counts columns from 0; editors and tsc count from 1.
const FIRST_COLUMN = 1

interface EsbuildLocation {
  readonly file: string
  readonly line: number
  readonly column: number
}

interface EsbuildMessage {
  readonly text: string
  readonly location?: EsbuildLocation | null
}

interface BuildFailure {
  readonly errors: readonly EsbuildMessage[]
}

function isLocation(value: unknown): value is EsbuildLocation {
  if (typeof value !== 'object' || value === null) return false
  if (!('file' in value) || !('line' in value) || !('column' in value)) return false
  return typeof value.file === 'string' && typeof value.line === 'number' && typeof value.column === 'number'
}

function isMessage(value: unknown): value is EsbuildMessage {
  if (typeof value !== 'object' || value === null) return false
  if (!('text' in value) || typeof value.text !== 'string') return false
  return !('location' in value) || value.location === null || value.location === undefined || isLocation(value.location)
}

function isBuildFailure(error: unknown): error is BuildFailure {
  return error instanceof Error && 'errors' in error && Array.isArray(error.errors) && error.errors.every(isMessage)
}

function describeMessage(message: EsbuildMessage): string {
  const location = message.location
  if (location === null || location === undefined) return message.text
  return `${location.file}:${location.line}:${location.column + FIRST_COLUMN}: ${message.text}`
}

// One line per esbuild message, as file:line:column: text. Anything that is not an esbuild failure is not described.
export function describeEsbuildErrors(error: unknown): string | undefined {
  if (!isBuildFailure(error)) return undefined
  return error.errors.map(describeMessage).join('\n')
}
