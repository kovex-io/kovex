import { Empty, HttpStatus, route, t, type ErrorEntry, type Kovex } from '@kovex/core'
import { TodoLimits, TodoPaths } from './todo-contract.ts'
import { TodoMessage, TodoNotFound, type TodoStore } from './todo-store.ts'

// At least one character that is not white space, so a title of only spaces is refused like an empty one.
const NOT_BLANK = '\\S'
const TODO_TAG = 'todos'

const Todo = t.Object({ id: t.Integer(), title: t.String(), done: t.Boolean(), createdAt: t.String() })
const Title = t.String({ minLength: 1, maxLength: TodoLimits.titleMaxLength, pattern: NOT_BLANK })
const TodoId = t.Object({ id: t.Integer({ minimum: 1 }) })
const TodoChanges = t.Object({ title: t.Optional(Title), done: t.Optional(t.Boolean()) }, { minProperties: 1 })

export const TodoErrorCode = {
  notFound: 'TODO_NOT_FOUND'
} as const

const todoMissing: ErrorEntry = { status: HttpStatus.NotFound, when: TodoNotFound, code: TodoErrorCode.notFound, message: TodoMessage.notFound }

export const TodoRoutes = {
  list: route({ summary: 'List the todos', tags: [TODO_TAG], response: { [HttpStatus.OK]: t.Object({ todos: t.Array(Todo) }) } }),
  create: route({ summary: 'Add a todo', tags: [TODO_TAG], body: t.Object({ title: Title }), response: { [HttpStatus.Created]: Todo } }),
  update: route({
    summary: 'Toggle a todo or change its title',
    tags: [TODO_TAG],
    params: TodoId,
    body: TodoChanges,
    response: { [HttpStatus.OK]: Todo },
    errors: [todoMissing]
  }),
  remove: route({ summary: 'Delete a todo', tags: [TODO_TAG], params: TodoId, response: { [HttpStatus.NoContent]: Empty }, errors: [todoMissing] })
} as const

export function registerTodoRoutes(app: Kovex, store: TodoStore): void {
  app.get(TodoPaths.todos, TodoRoutes.list, async () => ({ todos: await store.list() }))
  app.post(TodoPaths.todos, TodoRoutes.create, (ctx) => store.create(ctx.body.title))
  app.patch(TodoPaths.todo, TodoRoutes.update, (ctx) => store.update(ctx.params.id, ctx.body))
  app.delete(TodoPaths.todo, TodoRoutes.remove, (ctx) => store.remove(ctx.params.id))
}
