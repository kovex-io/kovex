import { createReadStream } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import type { Readable } from 'node:stream'

/** What `Static` reads about a file. */
export interface FileStat {
  readonly size: number
  readonly mtimeMs: number
  readonly isFile: boolean
  readonly isDirectory: boolean
}

/** What `Static` needs from a disk, so a test or another storage can stand in for it. */
export interface StaticFileSystem {
  /** `undefined` when nothing is at the path. */
  stat(path: string): Promise<FileStat | undefined>
  realpath(path: string): Promise<string>
  readFile(path: string): Promise<Buffer>
  openStream(path: string): Readable
}

const MISSING_CODES: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR', 'ENAMETOOLONG', 'ELOOP'])

const isMissing = (error: unknown): boolean =>
  error instanceof Error && 'code' in error && typeof error.code === 'string' && MISSING_CODES.has(error.code)

export const nodeFileSystem: StaticFileSystem = {
  async stat(path) {
    try {
      const info = await stat(path)
      return { size: info.size, mtimeMs: info.mtimeMs, isFile: info.isFile(), isDirectory: info.isDirectory() }
    } catch (error: unknown) {
      if (isMissing(error)) return undefined
      throw error
    }
  },
  realpath: (path) => realpath(path),
  readFile: (path) => readFile(path),
  openStream: (path) => createReadStream(path)
}
