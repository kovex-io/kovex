import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { TodoLimits, type TodoChanges, type TodoView } from '../src/todo-contract.ts'

const ESCAPE_KEY = 'Escape'

interface TodoItemProps {
  readonly todo: TodoView
  onChange(id: number, changes: TodoChanges): Promise<boolean>
  onRemove(id: number): Promise<boolean>
}

function TitleEditor({ todo, onDone, onChange }: TodoItemProps & { onDone(): void }) {
  const [title, setTitle] = useState(todo.title)
  const save = (event: FormEvent) => {
    event.preventDefault()
    void onChange(todo.id, { title }).then((saved) => { if (saved) onDone() })
  }
  const cancelOnEscape = (event: KeyboardEvent) => { if (event.key === ESCAPE_KEY) onDone() }
  return (
    <form className="edit" onSubmit={save}>
      <input name="title" aria-label="Title" value={title} maxLength={TodoLimits.titleMaxLength} required autoFocus
        onChange={(event) => setTitle(event.target.value)} onKeyDown={cancelOnEscape} />
      <button type="submit">Save</button>
      <button type="button" onClick={onDone}>Cancel</button>
    </form>
  )
}

/** One todo: a checkbox that toggles it, its title, and buttons to edit or delete it. */
export function TodoItem(props: TodoItemProps) {
  const { todo, onChange, onRemove } = props
  const [editing, setEditing] = useState(false)
  if (editing) return <li><TitleEditor {...props} onDone={() => setEditing(false)} /></li>
  return (
    <li className={todo.done ? 'done' : undefined}>
      <input type="checkbox" aria-label={`Done: ${todo.title}`} checked={todo.done} onChange={() => void onChange(todo.id, { done: !todo.done })} />
      <span className="title" onDoubleClick={() => setEditing(true)}>{todo.title}</span>
      <button type="button" onClick={() => setEditing(true)}>Edit</button>
      <button type="button" className="danger" onClick={() => void onRemove(todo.id)}>Delete</button>
    </li>
  )
}
