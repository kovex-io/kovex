import type { KovexBuilder } from './builder.ts'

/** Ktor-style plugin: configured and applied through `app.install(plugin, config)`. */
export interface Plugin<C = void> {
  readonly name: string
  install(app: KovexBuilder, config: C): void
}
