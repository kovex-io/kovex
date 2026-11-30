import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseManifest } from '../../../../scripts/release/example-versions.ts'

const GITHUB = fileURLToPath(new URL('../../../../.github/', import.meta.url))
const WORKFLOWS = join(GITHUB, 'workflows')
const RULESETS = join(GITHUB, 'rulesets')
const workflowNames = readdirSync(WORKFLOWS).filter((name) => name.endsWith('.yml'))
const read = (name: string): string => readFileSync(join(WORKFLOWS, name), 'utf8')

// `uses: owner/repo@<40 hex> # v1.2.3`. A tag can be moved to other code; a commit cannot.
const PINNED_ACTION = /^\s*(?:- )?uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/
const USES_LINE = /^\s*(?:- )?uses:/
const READ_ONLY_DEFAULT = /^permissions:\n {2}contents: read\n/m
const OIDC_PERMISSION = 'id-token: write'
const PUBLISH_WORKFLOW = 'publish.yml'
const EXPECTED_WORKFLOWS = ['ci.yml', 'publish.yml', 'release-prs.yml']

test('the three workflows exist', () => {
  assert.deepEqual(workflowNames.toSorted(), EXPECTED_WORKFLOWS)
})

for (const name of workflowNames) {
  test(`${name}: every action is pinned to a full commit SHA with a version comment`, () => {
    const uses = read(name).split('\n').filter((line) => USES_LINE.test(line))
    assert.ok(uses.length > 0, 'the workflow uses at least one action')
    for (const line of uses) assert.match(line, PINNED_ACTION)
  })

  test(`${name}: top-level permissions are contents: read`, () => {
    assert.match(read(name), READ_ONLY_DEFAULT)
  })

  test(`${name}: ${name === PUBLISH_WORKFLOW ? 'asks' : 'does not ask'} for id-token: write`, () => {
    assert.equal(read(name).includes(OIDC_PERMISSION), name === PUBLISH_WORKFLOW)
  })
}

test('no workflow reads an npm token: publishing uses OIDC only', () => {
  for (const name of workflowNames) assert.doesNotMatch(read(name), /NPM_TOKEN|NODE_AUTH_TOKEN/)
})

test('Dependabot opens its pull requests against dev', () => {
  const updates = readFileSync(join(GITHUB, 'dependabot.yml'), 'utf8').split('package-ecosystem:').slice(1)
  assert.ok(updates.length > 0)
  for (const update of updates) assert.match(update, /target-branch: dev\n/)
})

for (const name of ['main.json', 'dev.json', 'tags.json', 'tag-creation.json']) {
  test(`rulesets/${name} is an active ruleset in valid JSON`, () => {
    const ruleset = parseManifest(readFileSync(join(RULESETS, name), 'utf8'))
    assert.equal(ruleset.enforcement, 'active')
    assert.ok(Array.isArray(ruleset.rules) && ruleset.rules.length > 0)
  })
}

// A workflow's jobs, as the text of each: a job starts at a key indented two spaces under `jobs:`.
function jobsOf(workflow: string): string[] {
  const [, jobs = ''] = workflow.split('\njobs:\n')
  return jobs.split(/\n(?= {2}[\w-]+:\n)/)
}

test('a job that can publish runs no install, build or test', () => {
  const publishing = jobsOf(read('publish.yml')).filter((job) => job.includes('id-token: write'))
  assert.equal(publishing.length, 2)
  for (const job of publishing) assert.doesNotMatch(job, /pnpm|smoke-install|check-pack/)
})

// A snapshot and a release enter different environments, so a reviewer can be required for the release alone.
const PUBLISH_ENVIRONMENTS: Readonly<Record<string, string>> = { 'snapshot-publish': 'npm-dev', 'release-publish': 'npm-release' }

test('each publishing job enters its own environment', () => {
  const jobs = jobsOf(read(PUBLISH_WORKFLOW))
  for (const [name, environment] of Object.entries(PUBLISH_ENVIRONMENTS)) {
    const job = jobs.find((text) => text.startsWith(`  ${name}:\n`))
    assert.ok(job !== undefined, `publish.yml has the job ${name}`)
    assert.match(job, new RegExp(`\\n {4}environment: ${environment}\\n`))
  }
})

const appTokenUses = (name: string): string[] => read(name).split('create-github-app-token@').slice(1).map((use) => use.split('\n      - ')[0] ?? '')

test('release-prs.yml: the App token is limited to contents and pull requests', () => {
  const uses = appTokenUses('release-prs.yml')
  assert.equal(uses.length, 1)
  for (const use of uses) assert.match(use, /permission-contents: write\n\s+permission-pull-requests: write\n/)
})

test('publish.yml: the App token that tags is limited to contents', () => {
  const uses = appTokenUses('publish.yml')
  assert.equal(uses.length, 1)
  for (const use of uses) {
    assert.match(use, /permission-contents: write$/)
    assert.doesNotMatch(use, /permission-pull-requests/)
  }
})

test('release-prs.yml can be run by hand', () => {
  assert.match(read('release-prs.yml'), /\n {2}workflow_dispatch:\n/)
})

test('release-prs.yml does not leave the App token in the checkout while dependencies install', () => {
  assert.match(read('release-prs.yml'), /persist-credentials: false/)
})

test('a pull request into main is refused while releasing changesets are pending', () => {
  const [job] = jobsOf(read('ci.yml')).filter((text) => text.startsWith('  release-source:'))
  assert.match(job ?? '', /release-state\.ts/)
  assert.match(job ?? '', /has_changesets == 'true'/)
})
