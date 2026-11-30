// An async module loader that changes nothing. Its presence alone makes Node's default load answer a CommonJS file with no source.
import { register } from 'node:module'

register('./pass-through-loader.mjs', import.meta.url)
