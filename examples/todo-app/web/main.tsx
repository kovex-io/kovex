import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'

const ROOT_ID = 'root'
const MISSING_ROOT = `index.html has no element with id "${ROOT_ID}"`

const container = document.getElementById(ROOT_ID)
if (container === null) throw new Error(MISSING_ROOT)
createRoot(container).render(<StrictMode><App /></StrictMode>)
