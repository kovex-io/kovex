// What the release entry scripts read from the working tree, the registry and the remote.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { manifestVersion, parseManifest } from './example-versions.ts'
import { type Changeset, isPublished, type PackageVersion, type ReleaseFacts } from './release-plan.ts'
import { findTarball, PACKAGE_DIRECTORIES, PUBLISHED_PACKAGES, REPO_ROOT, tarballFile } from './tarballs.ts'

const CHANGESET_DIRECTORY = '.changeset'
const MANIFEST = 'package.json'
const CHANGELOG = 'CHANGELOG.md'
const REMOTE = 'origin'

export function packageVersions(): PackageVersion[] {
  return PUBLISHED_PACKAGES.map((name) => {
    const manifest = readFileSync(join(REPO_ROOT, PACKAGE_DIRECTORIES[name], MANIFEST), 'utf8')
    return { name, version: manifestVersion(parseManifest(manifest)) }
  })
}

export function packageChangelogs(): { name: string; changelog: string }[] {
  return PUBLISHED_PACKAGES.map((name) => ({ name, changelog: readFileSync(join(REPO_ROOT, PACKAGE_DIRECTORIES[name], CHANGELOG), 'utf8') }))
}

function changesets(): Changeset[] {
  const directory = join(REPO_ROOT, CHANGESET_DIRECTORY)
  return readdirSync(directory).map((file) => ({ file: `${CHANGESET_DIRECTORY}/${file}`, content: readFileSync(join(directory, file), 'utf8') }))
}

/** The name and version each tarball in `directory` would publish, read from the tarball itself. */
export function tarballVersions(directory: string): PackageVersion[] {
  return PUBLISHED_PACKAGES.map((name) => {
    const manifest = tarballFile(findTarball(directory, name), MANIFEST)
    return { name, version: manifestVersion(parseManifest(manifest)) }
  })
}

export function publishedOnNpm(name: string, version: string): boolean {
  const result = spawnSync('npm', ['view', `${name}@${version}`, 'version'], { encoding: 'utf8' })
  return isPublished(result, version)
}

// `git ls-remote --exit-code` exits 2 when the remote has no matching ref.
const NO_MATCHING_REF = 2
const LS_REMOTE_FAILED = 'git ls-remote failed'

function tagOnRemote(tag: string): boolean {
  const result = spawnSync('git', ['ls-remote', '--exit-code', '--tags', REMOTE, `refs/tags/${tag}`], { cwd: REPO_ROOT, encoding: 'utf8' })
  if (result.status === 0) return true
  if (result.status === NO_MATCHING_REF) return false
  throw new Error(`${LS_REMOTE_FAILED}: ${result.stderr.trim()}`)
}

export function releaseFacts(): ReleaseFacts {
  return { changesets: changesets(), packages: packageVersions(), published: publishedOnNpm, tagExists: tagOnRemote }
}
