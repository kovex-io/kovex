import path from 'node:path'
import { createTodoApp } from './app.ts'
import { todoEnvironment } from './config.ts'

// `kovex build` puts the bundle in dist/, a sibling of src/, so public/ is one folder up from both.
const PUBLIC_DIR = path.resolve(import.meta.dirname, '..', 'public')

// The generated server file starts this app; the entry only describes it.
export default createTodoApp({ databaseUrl: todoEnvironment(process.env).DATABASE_URL, publicDir: PUBLIC_DIR })
