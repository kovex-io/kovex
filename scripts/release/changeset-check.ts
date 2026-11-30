// Fails a pull request into `dev` that adds no changeset.
// Reads BASE_SHA, HEAD_REF, PR_AUTHOR and FROM_FORK ("true" or "false") from the environment.
import { execFileSync } from 'node:child_process'
import { changesetCheck } from './release-plan.ts'
import { REPO_ROOT } from './tarballs.ts'

const NOT_SET = ' is not set'

function required(name: string): string {
  const value = process.env[name]
  if (value === undefined || value === '') throw new Error(`${name}${NOT_SET}`)
  return value
}

// Files the pull request adds: what is new on HEAD since it left the base branch.
function addedFiles(baseSha: string): string[] {
  const diff = execFileSync('git', ['diff', '--name-only', '--diff-filter=A', `${baseSha}...HEAD`], { cwd: REPO_ROOT, encoding: 'utf8' })
  return diff.split('\n').filter((line) => line !== '')
}

function main(): void {
  const problem = changesetCheck({
    changedFiles: addedFiles(required('BASE_SHA')),
    headRef: required('HEAD_REF'),
    author: required('PR_AUTHOR'),
    fromFork: required('FROM_FORK') === 'true'
  })
  if (problem !== undefined) throw new Error(problem)
}

main()
