// What the server and the page agree on. It imports nothing, so the browser bundle never pulls in server code.

export const TodoPaths = {
  api: '/api',
  todos: '/api/todos',
  todo: '/api/todos/:id',
  idParameter: ':id'
} as const

export const TodoLimits = {
  titleMaxLength: 200
} as const

/** A todo as the API sends it: the creation time is an ISO 8601 string. */
export interface TodoView {
  readonly id: number
  readonly title: string
  readonly done: boolean
  readonly createdAt: string
}

export interface TodoChanges {
  readonly title?: string
  readonly done?: boolean
}

export function todoPath(id: number | string): string {
  return TodoPaths.todo.replace(TodoPaths.idParameter, String(id))
}
