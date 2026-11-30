import { Kovex } from '../src/app/app.ts'

// Type-level test: `pnpm typecheck` is the assertion. The own-stack-only limit must not compile on the default transport.
function ownStackLimitIsNotOffered(): Kovex {
  // @ts-expect-error: maxUriBytes is own-stack only; the default transport cannot honour it
  return new Kovex({ server: { limits: { maxUriBytes: 1 } } })
}

export { ownStackLimitIsNotOffered }
