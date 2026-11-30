// The decisions the release workflows make, as functions of plain data so they can be tested without GitHub or npm.

const CHANGESET_DIRECTORY = '.changeset/'
const CHANGESET_EXTENSION = '.md'
const CHANGESET_README = '.changeset/README.md'
const PATH_SEPARATOR = '/'

function isChangeset(file: string): boolean {
  if (!file.startsWith(CHANGESET_DIRECTORY) || !file.endsWith(CHANGESET_EXTENSION) || file === CHANGESET_README) return false
  return !file.slice(CHANGESET_DIRECTORY.length).includes(PATH_SEPARATOR)
}

/** Whether a list of repository paths holds a pending changeset. */
export function hasChangesets(files: readonly string[]): boolean {
  return files.some(isChangeset)
}

export interface Changeset {
  readonly file: string
  readonly content: string
}

const FRONT_MATTER_FENCE = '---'

/** Whether a changeset bumps a package. An empty one (`pnpm changeset --empty`) has nothing between its two `---` lines. */
export function isReleasingChangeset(content: string): boolean {
  const lines = content.split('\n').map((line) => line.trim())
  const open = lines.indexOf(FRONT_MATTER_FENCE)
  const close = lines.indexOf(FRONT_MATTER_FENCE, open + 1)
  return open !== -1 && close !== -1 && lines.slice(open + 1, close).some((line) => line !== '')
}

function isPending(changeset: Changeset): boolean {
  return isChangeset(changeset.file) && isReleasingChangeset(changeset.content)
}

/** The branch the Version Packages pull request is opened from; it consumes changesets, so it adds none. */
export const VERSION_BRANCH = 'changeset-release/dev'
const DEPENDABOT = 'dependabot[bot]'
const NO_CHANGESET = 'This pull request adds no changeset. Run "pnpm changeset" and commit the file it writes.'

export interface PullRequest {
  readonly changedFiles: readonly string[]
  readonly headRef: string
  readonly author: string
  /** A fork can name its branch anything, so only a branch of this repository can be the Version Packages branch. */
  readonly fromFork: boolean
}

/** The problem with a pull request into `dev`, if it has one. */
export function changesetCheck(pull: PullRequest): string | undefined {
  const isVersionPullRequest = pull.headRef === VERSION_BRANCH && !pull.fromFork
  if (isVersionPullRequest || pull.author === DEPENDABOT) return undefined
  return hasChangesets(pull.changedFiles) ? undefined : NO_CHANGESET
}

export interface PackageVersion {
  readonly name: string
  readonly version: string
}

/** The packages a release run still has to publish, in the order given. A re-run after a half-finished release skips what is already there. */
export function packagesToPublish(packages: readonly PackageVersion[], published: (name: string, version: string) => boolean): string[] {
  return packages.filter((pkg) => !published(pkg.name, pkg.version)).map((pkg) => pkg.name)
}

const VERSION_HEADING = '## '

/** The text under `## <version>` in a Changesets changelog, up to the next version heading. */
export function changelogSection(changelog: string, version: string): string {
  const lines = changelog.split('\n')
  const start = lines.indexOf(`${VERSION_HEADING}${version}`)
  if (start === -1) return ''
  const rest = lines.slice(start + 1)
  const end = rest.findIndex((line) => line.startsWith(VERSION_HEADING))
  return rest.slice(0, end === -1 ? rest.length : end).join('\n').trim()
}

export const DistTag = { Latest: 'latest', Dev: 'dev' } as const
export type DistTag = (typeof DistTag)[keyof typeof DistTag]

const PRERELEASE_MARKER = '-'
const SNAPSHOT_MARKER = `-${DistTag.Dev}-`

/** Releases go out under `latest` and snapshots (`x.y.z-dev-<time>`) under `dev`; nothing else is published. */
export function versionFitsTag(version: string, tag: DistTag): boolean {
  if (tag === DistTag.Dev) return version.includes(SNAPSHOT_MARKER)
  return !version.includes(PRERELEASE_MARKER)
}

export interface CommandResult {
  readonly status: number | null
  readonly stdout: string
  readonly stderr: string
}

const NOT_FOUND = 'E404'

const ReleaseMessage = {
  viewFailed: (detail: string): string => `npm view failed: ${detail}`,
  noPackages: 'no packages to release',
  versionsDiffer: (first: PackageVersion, other: PackageVersion): string => `${first.name} is ${first.version} but ${other.name} is ${other.version}`,
  notSnapshot: (pkg: PackageVersion): string => `${pkg.name}@${pkg.version} is not a snapshot version; nothing to publish under "${DistTag.Dev}"`,
  unfit: (pkg: PackageVersion, tag: DistTag): string => `${pkg.name}@${pkg.version} must not be published under the "${tag}" tag`,
  allPublished: (version: string): string => `every package is already on npm at ${version}`
} as const

/** Reads the result of `npm view <name>@<version> version`. A registry failure throws, so an outage is never read as "not published". */
export function isPublished(result: CommandResult, version: string): boolean {
  if (result.status === 0) return result.stdout.trim() === version
  if (result.stderr.includes(NOT_FOUND)) return false
  throw new Error(ReleaseMessage.viewFailed(result.stderr.trim()))
}

export interface ReleaseFacts {
  /** The files in `.changeset/`, with their text. Empty changesets do not hold a release back. */
  readonly changesets: readonly Changeset[]
  readonly packages: readonly PackageVersion[]
  readonly published: (name: string, version: string) => boolean
  readonly tagExists: (tag: string) => boolean
}

export interface ReleaseState {
  readonly hasChangesets: boolean
  readonly version: string
  readonly tag: string
  readonly toPublish: readonly string[]
  readonly tagExists: boolean
}

const TAG_PREFIX = 'v'

// The packages are one Changesets fixed group, so they carry one version.
export function sharedVersion(packages: readonly PackageVersion[]): string {
  const [first, ...rest] = packages
  if (first === undefined) throw new Error(ReleaseMessage.noPackages)
  const other = rest.find((pkg) => pkg.version !== first.version)
  if (other !== undefined) throw new Error(ReleaseMessage.versionsDiffer(first, other))
  return first.version
}

export function releaseState(facts: ReleaseFacts): ReleaseState {
  const version = sharedVersion(facts.packages)
  const tag = `${TAG_PREFIX}${version}`
  return {
    hasChangesets: facts.changesets.some(isPending),
    version,
    tag,
    toPublish: packagesToPublish(facts.packages, facts.published),
    tagExists: facts.tagExists(tag)
  }
}

const NAME_SEPARATOR = ' '

/** The state as `key=value` lines for `$GITHUB_OUTPUT`. */
export function outputLines(state: ReleaseState): string[] {
  return [
    `has_changesets=${state.hasChangesets}`,
    `version=${state.version}`,
    `tag=${state.tag}`,
    `to_publish=${state.toPublish.join(NAME_SEPARATOR)}`,
    `tag_exists=${state.tagExists}`
  ]
}

export interface PackageChangelog {
  readonly name: string
  readonly changelog: string
}

const SECTION_SEPARATOR = '\n\n'

/** The body of a release: each package's changelog section for the version, under the package's name. */
export function releaseNotes(packages: readonly PackageChangelog[], version: string): string {
  return packages
    .map((pkg) => ({ name: pkg.name, section: changelogSection(pkg.changelog, version) }))
    .filter((entry) => entry.section !== '')
    .map((entry) => `${VERSION_HEADING}${entry.name}${SECTION_SEPARATOR}${entry.section}`)
    .join(SECTION_SEPARATOR)
}

export const PublishKind = { Publish: 'publish', Nothing: 'nothing' } as const

export type PublishPlan =
  | { readonly kind: typeof PublishKind.Publish; readonly names: readonly string[] }
  | { readonly kind: typeof PublishKind.Nothing; readonly reason: string }

/** What a publish run does with the packed versions. A version that does not belong under `latest` throws; one that is no snapshot is left alone under `dev`. */
export function publishPlan(packages: readonly PackageVersion[], tag: DistTag, published: (name: string, version: string) => boolean): PublishPlan {
  const unfit = packages.find((pkg) => !versionFitsTag(pkg.version, tag))
  if (unfit !== undefined && tag === DistTag.Dev) return { kind: PublishKind.Nothing, reason: ReleaseMessage.notSnapshot(unfit) }
  if (unfit !== undefined) throw new Error(ReleaseMessage.unfit(unfit, tag))
  const names = packagesToPublish(packages, published)
  if (names.length === 0) return { kind: PublishKind.Nothing, reason: ReleaseMessage.allPublished(sharedVersion(packages)) }
  return { kind: PublishKind.Publish, names }
}
