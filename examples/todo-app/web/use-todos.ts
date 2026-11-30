import { useCallback, useEffect, useState } from 'react'
import type { TodoChanges, TodoView } from '../src/todo-contract.ts'
import { ApiError, ApiMessage, todoApi } from './api.ts'

export const LoadPhase = { loading: 'loading', ready: 'ready', failed: 'failed' } as const
export type LoadPhase = (typeof LoadPhase)[keyof typeof LoadPhase]

export interface Todos {
  readonly todos: readonly TodoView[]
  readonly phase: LoadPhase
  readonly error: string | undefined
  add(title: string): Promise<boolean>
  update(id: number, changes: TodoChanges): Promise<boolean>
  remove(id: number): Promise<boolean>
}

// A fetch that never reached the server rejects with a TypeError whose text differs per browser.
const messageOf = (error: unknown): string => (error instanceof ApiError ? error.message : ApiMessage.unreachable)

const replaced = (todos: readonly TodoView[], next: TodoView): TodoView[] => todos.map((todo) => (todo.id === next.id ? next : todo))

/** The todo list and the actions on it. An action answers whether it succeeded; a failure is shown in `error` and leaves the list as it was. */
export function useTodos(): Todos {
  const [todos, setTodos] = useState<readonly TodoView[]>([])
  const [phase, setPhase] = useState<LoadPhase>(LoadPhase.loading)
  const [error, setError] = useState<string | undefined>()
  const attempt = useCallback((action: Promise<void>): Promise<boolean> => action.then(
    () => { setError(undefined); return true },
    (failure: unknown) => { setError(messageOf(failure)); return false }
  ), [])
  useEffect(() => {
    todoApi.list().then((loaded) => { setTodos(loaded); setPhase(LoadPhase.ready) }, (failure: unknown) => { setError(messageOf(failure)); setPhase(LoadPhase.failed) })
  }, [])
  return {
    todos, phase, error,
    add: (title) => attempt(todoApi.create(title).then((todo) => setTodos((list) => [...list, todo]))),
    update: (id, changes) => attempt(todoApi.update(id, changes).then((todo) => setTodos((list) => replaced(list, todo)))),
    remove: (id) => attempt(todoApi.remove(id).then(() => setTodos((list) => list.filter((todo) => todo.id !== id))))
  }
}
