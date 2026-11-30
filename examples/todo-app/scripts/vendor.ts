// Packs @kovex/core and @kovex/build from this repository into vendor/, where the overrides in pnpm-workspace.yaml
// read them until the packages are published. Run with: pnpm vendor
import { execFileSync } from 'node:child_process'
import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'

const APP_ROOT = resolve(import.meta.dirname, '..')
const PACKAGES_DIR = resolve(APP_ROOT, '..', '..', 'packages')
const VENDOR_DIR = join(APP_ROOT, 'vendor')
const PACKED = ['core', 'build'] as const

await rm(VENDOR_DIR, { recursive: true, force: true })
await mkdir(VENDOR_DIR)
for (const name of PACKED) {
  execFileSync('pnpm', ['pack', '--out', join(VENDOR_DIR, `kovex-${name}.tgz`)], { cwd: join(PACKAGES_DIR, name), stdio: 'inherit' })
}
