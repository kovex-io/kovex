/** Thrown by `install` when the configuration cannot serve files safely. */
export class StaticConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StaticConfigError'
  }
}

export const StaticMessage = {
  rootMissing: (root: string): string => `Static: root ${root} does not exist`,
  invalidPrefix: (prefix: string): string => `Static: prefix must start with a slash, got ${prefix}`,
  invalidIndex: (index: string): string => `Static: index must be a plain file name, got ${index}`,
  invalidExclude: (prefix: string): string => `Static: an excluded prefix must start with a slash, got ${prefix}`
} as const
