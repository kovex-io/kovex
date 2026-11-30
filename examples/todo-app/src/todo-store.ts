import { Prisma, type PrismaClient, type Todo } from '@prisma/client'
import type { TodoChanges, TodoView } from './todo-contract.ts'

const PrismaErrorCode = {
  recordNotFound: 'P2025'
} as const

export const TodoMessage = {
  notFound: 'Todo not found'
} as const

/** Thrown for an id that names no todo; the route's error entry turns it into a 404. */
export class TodoNotFound extends Error {
  constructor() {
    super(TodoMessage.notFound)
  }
}

const viewOf = (todo: Todo): TodoView => ({ id: todo.id, title: todo.title, done: todo.done, createdAt: todo.createdAt.toISOString() })

/** The todos table, in the order they were created. */
export class TodoStore {
  readonly #prisma: PrismaClient

  constructor(prisma: PrismaClient) {
    this.#prisma = prisma
  }

  async list(): Promise<TodoView[]> {
    const todos = await this.#prisma.todo.findMany({ orderBy: { id: 'asc' } })
    return todos.map(viewOf)
  }

  async create(title: string): Promise<TodoView> {
    return viewOf(await this.#prisma.todo.create({ data: { title } }))
  }

  async update(id: number, changes: TodoChanges): Promise<TodoView> {
    return viewOf(await this.#prisma.todo.update({ where: { id }, data: changes }).catch(rethrowMissing))
  }

  async remove(id: number): Promise<void> {
    await this.#prisma.todo.delete({ where: { id } }).catch(rethrowMissing)
  }

  async isReachable(): Promise<boolean> {
    await this.#prisma.$queryRaw`SELECT 1`
    return true
  }
}

function rethrowMissing(error: unknown): never {
  const missing = error instanceof Prisma.PrismaClientKnownRequestError && error.code === PrismaErrorCode.recordNotFound
  throw missing ? new TodoNotFound() : error
}
