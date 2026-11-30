// The weight of a package as an installer receives it: every published file, counted once.
export interface PublishedFile {
  readonly path: string
  readonly bytes: number
}

export interface InstallSize {
  readonly files: number
  readonly bytes: number
}

export function installSize(files: readonly PublishedFile[]): InstallSize {
  return { files: files.length, bytes: files.reduce((total, file) => total + file.bytes, 0) }
}
