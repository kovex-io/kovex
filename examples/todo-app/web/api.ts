import { TodoPaths, todoPath, type TodoChanges, type TodoView } from '../src/todo-contract.ts'

// The browser bundle does not import @kovex/core, which is a Node package; these are the few HTTP names it needs.
const JSON_MEDIA_TYPE = 'application/json'
const Header = { accept: 'accept', contentType: 'content-type' } as const
const Method = { get: 'GET', post: 'POST', patch: 'PATCH', delete: 'DELETE' } as const

export const ApiMessage = {
  unexpectedReply: 'The server sent a reply this page does not understand',
  unreachable: 'The server could not be reached',
  failed: (status: number, title: string) => `${title} (${status})`
} as const

/** A reply that is not a success, or one the page cannot read; `message` is safe to show. */
export class ApiError extends Error {}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> => typeof value === 'object' && value !== null

function isTodo(value: unknown): value is TodoView {
  return isRecord(value) && typeof value.id === 'number' && typeof value.title === 'string' &&
    typeof value.done === 'boolean' && typeof value.createdAt === 'string'
}

function todoFrom(value: unknown): TodoView {
  if (!isTodo(value)) throw new ApiError(ApiMessage.unexpectedReply)
  return value
}

function todosFrom(value: unknown): TodoView[] {
  if (!isRecord(value) || !Array.isArray(value.todos)) throw new ApiError(ApiMessage.unexpectedReply)
  return value.todos.map(todoFrom)
}

async function failureOf(response: Response): Promise<ApiError> {
  const problem: unknown = await response.json().catch(() => undefined)
  const title = isRecord(problem) && typeof problem.title === 'string' ? problem.title : response.statusText
  return new ApiError(ApiMessage.failed(response.status, title))
}

async function send(path: string, method: string, body?: TodoChanges): Promise<Response> {
  const headers: Record<string, string> = { [Header.accept]: JSON_MEDIA_TYPE }
  if (body !== undefined) headers[Header.contentType] = JSON_MEDIA_TYPE
  const response = await fetch(path, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  if (!response.ok) throw await failureOf(response)
  return response
}

// Every reply passes through a reader that checks its shape before the page sees it.
async function receive<T>(reply: Promise<Response>, read: (value: unknown) => T): Promise<T> {
  return read(await (await reply).json())
}

/** The todo API as the page calls it. */
export const todoApi = {
  list: (): Promise<TodoView[]> => receive(send(TodoPaths.todos, Method.get), todosFrom),
  create: (title: string): Promise<TodoView> => receive(send(TodoPaths.todos, Method.post, { title }), todoFrom),
  update: (id: number, changes: TodoChanges): Promise<TodoView> => receive(send(todoPath(id), Method.patch, changes), todoFrom),
  remove: async (id: number): Promise<void> => { await send(todoPath(id), Method.delete) }
} as const
