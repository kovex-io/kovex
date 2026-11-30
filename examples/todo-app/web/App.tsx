import { useState, type FormEvent } from 'react'
import { TodoLimits } from '../src/todo-contract.ts'
import { TodoItem } from './TodoItem.tsx'
import { LoadPhase, useTodos, type Todos } from './use-todos.ts'

function AddTodo({ add }: Pick<Todos, 'add'>) {
  const [title, setTitle] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    void add(title).then((saved) => { if (saved) setTitle('') })
  }
  return (
    <form className="add" onSubmit={submit}>
      <input name="title" aria-label="New todo" placeholder="What needs doing?" value={title} maxLength={TodoLimits.titleMaxLength} required
        onChange={(event) => setTitle(event.target.value)} />
      <button type="submit">Add</button>
    </form>
  )
}

function TodoList({ todos, phase, update, remove }: Todos) {
  if (phase === LoadPhase.loading) return <p className="status">Loading…</p>
  if (phase === LoadPhase.failed) return null
  if (todos.length === 0) return <p className="status">Nothing to do.</p>
  return <ul>{todos.map((todo) => <TodoItem key={todo.id} todo={todo} onChange={update} onRemove={remove} />)}</ul>
}

/** The single page: the form to add a todo, the list, and the last error, if any. */
export function App() {
  const todos = useTodos()
  return (
    <main>
      <h1>Todos</h1>
      <AddTodo add={todos.add} />
      {todos.error === undefined ? null : <p className="error" role="alert">{todos.error}</p>}
      <TodoList {...todos} />
    </main>
  )
}
