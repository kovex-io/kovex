import { dirname, join } from 'node:path'

const PACKAGE_MANIFEST = 'package.json'

export class ProjectRootNotFound extends Error {
  constructor(entry: string) {
    super(`no ${PACKAGE_MANIFEST} found above ${entry}`)
    this.name = 'ProjectRootNotFound'
  }
}

// The watch root must include package.json and tsconfig files that sit above the entry directory.
export function findProjectRoot(entry: string, exists: (path: string) => boolean): string {
  let directory = dirname(entry)
  while (!exists(join(directory, PACKAGE_MANIFEST))) {
    const parent = dirname(directory)
    if (parent === directory) throw new ProjectRootNotFound(entry)
    directory = parent
  }
  return directory
}
