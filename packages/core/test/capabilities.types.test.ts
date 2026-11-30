import type { KovexBuilder } from '../src/app/builder.ts'
import { Capability } from '../src/app/capabilities.ts'

// Type-level test: `pnpm typecheck` is the assertion. `provide` takes a Capability, so a misspelt name does not compile.
function provideTakesOnlyACapability(app: KovexBuilder): KovexBuilder {
  // @ts-expect-error: 'validaton' is not a Capability
  return app.provide('validaton').provide(Capability.Validation)
}

export { provideTakesOnlyACapability }
