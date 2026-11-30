import { defineConfig, t } from '@kovex/core'

export const TodoDefaults = {
  databaseUrl: 'file:./data/todos.db',
  writesPerWindow: 30,
  writeWindowMs: 60_000
} as const

const TodoEnvironment = t.Object({
  DATABASE_URL: t.String({ minLength: 1, default: TodoDefaults.databaseUrl })
})

export type TodoEnvironment = t.Static<typeof TodoEnvironment>

/** The settings read from the environment, with their defaults; a value that breaks the schema throws `ConfigError`. */
export function todoEnvironment(env: Readonly<Record<string, string | undefined>>): TodoEnvironment {
  return defineConfig(TodoEnvironment, env)
}
