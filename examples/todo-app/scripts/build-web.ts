// Bundles the React page into public/: index.html, app.js and styles.css. Run with: pnpm build:web
import { copyFile, mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const APP_ROOT = resolve(import.meta.dirname, '..')
const WEB_DIR = join(APP_ROOT, 'web')
const PUBLIC_DIR = join(APP_ROOT, 'public')
const ENTRY = join(WEB_DIR, 'main.tsx')
const BUNDLE = join(PUBLIC_DIR, 'app.js')
const COPIED_FILES = ['index.html', 'styles.css'] as const
const BROWSER_TARGET = 'es2022'
const PRODUCTION = JSON.stringify('production')

await rm(PUBLIC_DIR, { recursive: true, force: true })
await mkdir(PUBLIC_DIR)
await build({
  entryPoints: [ENTRY],
  outfile: BUNDLE,
  bundle: true,
  minify: true,
  format: 'esm',
  platform: 'browser',
  target: BROWSER_TARGET,
  legalComments: 'none',
  define: { 'process.env.NODE_ENV': PRODUCTION }
})
await Promise.all(COPIED_FILES.map((file) => copyFile(join(WEB_DIR, file), join(PUBLIC_DIR, file))))
