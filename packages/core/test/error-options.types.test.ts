import { Type as t } from 'typebox'
import { Kovex } from '../src/app/app.ts'

// Type-level test: `pnpm typecheck` is the assertion. The error body's format must return what its schema describes.
const schema = t.Object({ code: t.String() })

function formatMustReturnTheSchemaType(): Kovex<typeof schema> {
  // @ts-expect-error: format must return the schema's static type
  return new Kovex({ errorBody: { schema, format: () => ({ code: 1 }) } })
}

function aMatchingFormatCompiles(): Kovex<typeof schema> {
  return new Kovex({ errorBody: { schema, format: (failure) => ({ code: failure.code }) } })
}

function anAppWithAnErrorBodyIsAKovex(): Kovex {
  const app: Kovex = new Kovex({ errorBody: { schema, format: (failure) => ({ code: failure.code }) } })
  return app
}

export { formatMustReturnTheSchemaType, aMatchingFormatCompiles, anAppWithAnErrorBodyIsAKovex }
