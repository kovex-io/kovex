// Packs the published packages and reads the tarballs back. The check and the smoke test both start from the
// same files that `npm publish` would upload.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { PublishedPackage } from './pack-contents.ts'

export const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))

export const PACKAGE_DIRECTORIES: Readonly<Record<PublishedPackage, string>> = {
  '@kovex/core': 'packages/core',
  '@kovex/build': 'packages/build'
}

/** Publish order: `@kovex/build` depends on `@kovex/core`. */
export const PUBLISHED_PACKAGES: readonly PublishedPackage[] = ['@kovex/core', '@kovex/build']

const TARBALL_ROOT = 'package/'
const TARBALL_EXTENSION = '.tgz'
const TEMP_PREFIX = 'kovex-pack-'
const EXTRACT_PREFIX = 'kovex-extract-'

/** The directory given on the command line, or a fresh temporary one. */
export function tarballDirectory(argument: string | undefined): string {
  if (argument === undefined) return mkdtempSync(join(tmpdir(), TEMP_PREFIX))
  mkdirSync(argument, { recursive: true })
  return argument
}

// `@kovex/core` is packed as `kovex-core-<version>.tgz`.
function tarballPrefix(name: PublishedPackage): string {
  return `${name.replace('@', '').replace('/', '-')}-`
}

export function findTarball(directory: string, name: PublishedPackage): string {
  const prefix = tarballPrefix(name)
  const matches = readdirSync(directory).filter((file) => file.startsWith(prefix) && file.endsWith(TARBALL_EXTENSION))
  const [only] = matches
  if (only === undefined || matches.length > 1) throw new Error(`expected one ${prefix}*${TARBALL_EXTENSION} in ${directory}, found ${matches.length}`)
  return join(directory, only)
}

export function packInto(directory: string, name: PublishedPackage): string {
  const cwd = join(REPO_ROOT, PACKAGE_DIRECTORIES[name])
  execFileSync('pnpm', ['pack', '--pack-destination', directory], { cwd, stdio: ['ignore', 'ignore', 'inherit'] })
  return findTarball(directory, name)
}

export function tarballFiles(tarball: string): string[] {
  const listing = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' })
  return listing.split('\n').filter((line) => line !== '').map((line) => line.slice(TARBALL_ROOT.length))
}

export function tarballFile(tarball: string, file: string): string {
  return execFileSync('tar', ['-xzOf', tarball, `${TARBALL_ROOT}${file}`], { encoding: 'utf8' })
}

/** Every file of a tarball with its size in bytes, read from a temporary extraction. */
export function tarballFileSizes(tarball: string): { path: string; bytes: number }[] {
  const directory = mkdtempSync(join(tmpdir(), EXTRACT_PREFIX))
  try {
    execFileSync('tar', ['-xzf', tarball, '-C', directory])
    return tarballFiles(tarball).map((path) => ({ path, bytes: statSync(join(directory, TARBALL_ROOT, path)).size }))
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}
