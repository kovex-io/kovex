export const ToggleValue = {
  On: 'on',
  Off: 'off'
} as const

export interface ToggleInput {
  cli?: boolean
  env: string | undefined
  option: boolean | undefined
  fallback: boolean
}

// The first decision that is set wins: the command line, then the environment, then the option, then the default.
export function resolveToggle(input: ToggleInput): boolean {
  if (input.cli !== undefined) return input.cli
  if (input.env === ToggleValue.On) return true
  if (input.env === ToggleValue.Off) return false
  return input.option ?? input.fallback
}
