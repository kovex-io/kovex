import { PORT_IN_USE_CODE } from './constants.ts'
import { InvalidEntryError } from './host.ts'
import { ProjectRootNotFound } from './project-root.ts'

function isPortInUse(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === PORT_IN_USE_CODE
}

// A port that is taken, an entry that is not an app, or a project root that does not exist will fail the same way on every retry,
// so the supervisor ends as a usage error instead of restarting.
export function isRepeatableStartupFailure(error: unknown): boolean {
  return isPortInUse(error) || error instanceof InvalidEntryError || error instanceof ProjectRootNotFound
}
