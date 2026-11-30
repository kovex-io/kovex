import { resolveToggle, ToggleValue } from '../../support/runtime/toggle.ts'

export const LogRequestsEnv = {
  Variable: 'KOVEX_LOG_REQUESTS',
  On: ToggleValue.On,
  Off: ToggleValue.Off,
} as const

// Measured: in production the per-request line costs more throughput than it is worth, so it is off unless asked for.
export const REQUEST_LOGGING_DEFAULT_IN_PRODUCTION = false
const REQUEST_LOGGING_DEFAULT_IN_DEVELOPMENT = true

export function resolveLogRequests(input: {
  env: string | undefined
  option: boolean | undefined
  dev: boolean
}): boolean {
  return resolveToggle({
    env: input.env,
    option: input.option,
    fallback: input.dev ? REQUEST_LOGGING_DEFAULT_IN_DEVELOPMENT : REQUEST_LOGGING_DEFAULT_IN_PRODUCTION,
  })
}
