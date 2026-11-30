import { test } from 'node:test'
import assert from 'node:assert/strict'
import { changelogSection, changesetCheck, DistTag, hasChangesets, isPublished, isReleasingChangeset, publishPlan, PublishKind, versionFitsTag, outputLines, packagesToPublish, releaseNotes, releaseState } from '../../../../scripts/release/release-plan.ts'

test('hasChangesets is true for a markdown file in .changeset other than the README', () => {
  assert.equal(hasChangesets(['.changeset/config.json', '.changeset/README.md', '.changeset/brave-cats-sing.md']), true)
})

test('hasChangesets is false with only the config and the README', () => {
  assert.equal(hasChangesets(['.changeset/config.json', '.changeset/README.md']), false)
  assert.equal(hasChangesets([]), false)
})

test('hasChangesets ignores markdown outside .changeset and in subdirectories', () => {
  assert.equal(hasChangesets(['docs/plugins.md', '.changeset/notes/draft.md', 'README.md']), false)
})

const PULL = { headRef: 'feat/x', author: 'someone', fromFork: false }

test('a pull request that adds no changeset is a problem', () => {
  const problem = changesetCheck({ ...PULL, changedFiles: ['packages/core/src/app/app.ts'] })
  assert.equal(problem, 'This pull request adds no changeset. Run "pnpm changeset" and commit the file it writes.')
})

test('a pull request that adds a changeset passes', () => {
  assert.equal(changesetCheck({ ...PULL, changedFiles: ['packages/core/src/app/app.ts', '.changeset/brave-cats-sing.md'] }), undefined)
})

test('the Version Packages pull request needs no changeset', () => {
  assert.equal(changesetCheck({ ...PULL, headRef: 'changeset-release/dev', changedFiles: ['packages/core/package.json'] }), undefined)
})

test('a Dependabot pull request needs no changeset', () => {
  assert.equal(changesetCheck({ ...PULL, author: 'dependabot[bot]', changedFiles: ['pnpm-lock.yaml'] }), undefined)
})

const PACKAGES = [{ name: '@kovex/core', version: '0.1.0' }, { name: '@kovex/build', version: '0.1.0' }]

test('nothing published yet: both packages, core first', () => {
  assert.deepEqual(packagesToPublish(PACKAGES, () => false), ['@kovex/core', '@kovex/build'])
})

test('a half-finished release publishes only the missing package', () => {
  assert.deepEqual(packagesToPublish(PACKAGES, (name) => name === '@kovex/core'), ['@kovex/build'])
})

test('a finished release publishes nothing', () => {
  assert.deepEqual(packagesToPublish(PACKAGES, () => true), [])
})

test('published is asked about the exact version', () => {
  const asked: string[] = []
  packagesToPublish(PACKAGES, (name, version) => { asked.push(`${name}@${version}`); return false })
  assert.deepEqual(asked, ['@kovex/core@0.1.0', '@kovex/build@0.1.0'])
})

const CHANGELOG = '# @kovex/core\n\n## 0.1.1\n\n### Patch Changes\n\n- Fix a thing.\n\n## 0.1.0\n\n### Minor Changes\n\n- First release.\n'

test('changelogSection returns the body under the version heading', () => {
  assert.equal(changelogSection(CHANGELOG, '0.1.1'), '### Patch Changes\n\n- Fix a thing.')
  assert.equal(changelogSection(CHANGELOG, '0.1.0'), '### Minor Changes\n\n- First release.')
})

test('changelogSection does not match a version that is only a prefix', () => {
  assert.equal(changelogSection(CHANGELOG, '0.1'), '')
})

test('changelogSection is empty for a version that is absent', () => {
  assert.equal(changelogSection(CHANGELOG, '9.9.9'), '')
})

const FACTS = {
  changesets: [],
  packages: PACKAGES,
  published: (): boolean => false,
  tagExists: (): boolean => false
}

test('releaseState reports the version, its tag and what is left to publish', () => {
  assert.deepEqual(releaseState(FACTS), {
    hasChangesets: false, version: '0.1.0', tag: 'v0.1.0', toPublish: ['@kovex/core', '@kovex/build'], tagExists: false
  })
})

test('releaseState after a half-finished release still asks for the tag', () => {
  const state = releaseState({ ...FACTS, published: (name) => name === '@kovex/core' })
  assert.deepEqual(state.toPublish, ['@kovex/build'])
  assert.equal(state.tagExists, false)
})

test('releaseState asks about the tag of the version', () => {
  const asked: string[] = []
  releaseState({ ...FACTS, tagExists: (tag) => { asked.push(tag); return true } })
  assert.deepEqual(asked, ['v0.1.0'])
})

test('releaseState refuses packages that carry different versions', () => {
  const packages = [{ name: '@kovex/core', version: '0.1.0' }, { name: '@kovex/build', version: '0.2.0' }]
  assert.throws(() => releaseState({ ...FACTS, packages }), /@kovex\/core is 0\.1\.0 but @kovex\/build is 0\.2\.0/)
})

test('outputLines writes one key=value line per fact, with the packages separated by spaces', () => {
  assert.deepEqual(outputLines(releaseState(FACTS)), [
    'has_changesets=false', 'version=0.1.0', 'tag=v0.1.0', 'to_publish=@kovex/core @kovex/build', 'tag_exists=false'
  ])
})

test('isPublished is true when npm view prints the version', () => {
  assert.equal(isPublished({ status: 0, stdout: '0.1.0\n', stderr: '' }, '0.1.0'), true)
})

test('isPublished is false when the package exists without that version', () => {
  assert.equal(isPublished({ status: 0, stdout: '', stderr: '' }, '0.1.0'), false)
})

test('isPublished is false when the registry answers 404', () => {
  assert.equal(isPublished({ status: 1, stdout: '', stderr: 'npm error code E404\nnpm error 404 Not Found' }, '0.1.0'), false)
})

test('isPublished throws on any other failure, so an outage is not read as "not published"', () => {
  assert.throws(() => isPublished({ status: 1, stdout: '', stderr: 'npm error code ETIMEDOUT' }, '0.1.0'), /npm view failed: npm error code ETIMEDOUT/)
})

test('releaseNotes joins the section of each package under its name', () => {
  const notes = releaseNotes([{ name: '@kovex/core', changelog: CHANGELOG }, { name: '@kovex/build', changelog: CHANGELOG }], '0.1.1')
  assert.equal(notes, '## @kovex/core\n\n### Patch Changes\n\n- Fix a thing.\n\n## @kovex/build\n\n### Patch Changes\n\n- Fix a thing.')
})

test('releaseNotes leaves out a package whose changelog has no such version', () => {
  assert.equal(releaseNotes([{ name: '@kovex/core', changelog: CHANGELOG }, { name: '@kovex/build', changelog: '' }], '0.1.1'), '## @kovex/core\n\n### Patch Changes\n\n- Fix a thing.')
})

test('a fork cannot skip the changeset check by naming its branch like the Version Packages branch', () => {
  const problem = changesetCheck({ headRef: 'changeset-release/dev', author: 'someone', fromFork: true, changedFiles: ['packages/core/package.json'] })
  assert.match(problem ?? '', /adds no changeset/)
})

test('a release version goes out under latest, not under dev', () => {
  assert.equal(versionFitsTag('0.1.0', DistTag.Latest), true)
  assert.equal(versionFitsTag('0.1.0', DistTag.Dev), false)
})

test('a snapshot version goes out under dev, not under latest', () => {
  assert.equal(versionFitsTag('0.2.0-dev-20261116093000', DistTag.Dev), true)
  assert.equal(versionFitsTag('0.2.0-dev-20261116093000', DistTag.Latest), false)
})

test('another prerelease fits neither tag', () => {
  assert.equal(versionFitsTag('0.2.0-rc.1', DistTag.Dev), false)
  assert.equal(versionFitsTag('0.2.0-rc.1', DistTag.Latest), false)
})

const RELEASING = '---\n"@kovex/core": minor\n"@kovex/build": minor\n---\n\nFirst public release.\n'
const EMPTY = '---\n---\n'

test('a changeset that names a package is a releasing changeset', () => {
  assert.equal(isReleasingChangeset(RELEASING), true)
})

test('an empty changeset releases nothing', () => {
  assert.equal(isReleasingChangeset(EMPTY), false)
  assert.equal(isReleasingChangeset('---\n\n---\n\nCI only.\n'), false)
})

test('only empty changesets pending: the release is not held back', () => {
  const state = releaseState({ ...FACTS, changesets: [{ file: '.changeset/quiet-dogs-nap.md', content: EMPTY }] })
  assert.equal(state.hasChangesets, false)
})

test('a releasing changeset beside an empty one is pending', () => {
  const changesets = [{ file: '.changeset/quiet-dogs-nap.md', content: EMPTY }, { file: '.changeset/brave-cats-sing.md', content: RELEASING }]
  assert.equal(releaseState({ ...FACTS, changesets }).hasChangesets, true)
})

test('the README in .changeset is never a pending changeset, whatever it holds', () => {
  assert.equal(releaseState({ ...FACTS, changesets: [{ file: '.changeset/README.md', content: RELEASING }] }).hasChangesets, false)
})

const SNAPSHOT = '0.2.0-dev-20261117093000'
const both = (version: string): { name: string; version: string }[] => [{ name: '@kovex/core', version }, { name: '@kovex/build', version }]
const nothingPublished = (): boolean => false

test('snapshot versions are published under dev, core first', () => {
  assert.deepEqual(publishPlan(both(SNAPSHOT), DistTag.Dev, nothingPublished), { kind: PublishKind.Publish, names: ['@kovex/core', '@kovex/build'] })
})

test('a release version under dev publishes nothing and says why', () => {
  assert.deepEqual(publishPlan(both('0.2.0'), DistTag.Dev, nothingPublished), {
    kind: PublishKind.Nothing,
    reason: '@kovex/core@0.2.0 is not a snapshot version; nothing to publish under "dev"'
  })
})

test('a prerelease version under latest is refused', () => {
  assert.throws(() => publishPlan(both(SNAPSHOT), DistTag.Latest, nothingPublished), /@kovex\/core@0\.2\.0-dev-20261117093000 must not be published under the "latest" tag/)
})

test('a re-run after a half-finished release publishes only the missing package', () => {
  assert.deepEqual(publishPlan(both('0.2.0'), DistTag.Latest, (name) => name === '@kovex/core'), { kind: PublishKind.Publish, names: ['@kovex/build'] })
})

test('a re-run with everything on npm has nothing to publish', () => {
  assert.deepEqual(publishPlan(both('0.2.0'), DistTag.Latest, () => true), { kind: PublishKind.Nothing, reason: 'every package is already on npm at 0.2.0' })
})
