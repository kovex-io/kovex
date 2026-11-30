import { LogEvent } from '../support/logging/log-event.ts'

/** Names of plugins that an ordering rule refers to, so neither plugin imports the other. */
export const PluginName = {
  Compression: 'compression',
  Static: 'static'
} as const

export interface PluginOrderRule {
  readonly plugin: string
  readonly before: string
  readonly warning: string
}

export const PluginOrder: readonly PluginOrderRule[] = [
  { plugin: PluginName.Compression, before: PluginName.Static, warning: LogEvent.CompressionAfterStatic }
]
