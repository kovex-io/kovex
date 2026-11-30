// Packs both packages and fails when a tarball holds a file it should not, or lacks one it must have.
// Usage: node scripts/release/check-pack.ts [directory to keep the tarballs in]
import {
  internalDeclarationProblems,
  PACK_RULES,
  packProblems,
  peerDependencyProblem,
  repositoryConditionProblems,
  shebangProblem,
  unshippedConditionProblems,
  withEntryFiles,
  type PublishedPackage
} from './pack-contents.ts'
import { manifestVersion, parseManifest } from './example-versions.ts'
import { findTarball, packInto, PUBLISHED_PACKAGES, tarballDirectory, tarballFile, tarballFiles } from './tarballs.ts'

const DIRECTORY_ARGUMENT = 2
const MANIFEST = 'package.json'
const CORE_PACKAGE: PublishedPackage = '@kovex/core'
const BUILD_PACKAGE: PublishedPackage = '@kovex/build'

function problemsOf(name: PublishedPackage, tarball: string): string[] {
  const files = tarballFiles(tarball)
  const manifest = tarballFile(tarball, MANIFEST)
  const rules = withEntryFiles(PACK_RULES[name], manifest)
  const problems = [
    ...packProblems(files, rules),
    ...unshippedConditionProblems(manifest, files),
    ...repositoryConditionProblems(manifest),
    ...internalDeclarationProblems(files, (file) => tarballFile(tarball, file))
  ]
  if (rules.shebangFile === undefined || !files.includes(rules.shebangFile)) return problems
  const shebang = shebangProblem(rules.shebangFile, tarballFile(tarball, rules.shebangFile))
  return shebang === undefined ? problems : [...problems, shebang]
}

function coreVersionIn(directory: string): string {
  return manifestVersion(parseManifest(tarballFile(findTarball(directory, CORE_PACKAGE), MANIFEST)))
}

function peerProblems(name: PublishedPackage, tarball: string, directory: string): string[] {
  if (name !== BUILD_PACKAGE) return []
  const problem = peerDependencyProblem(tarballFile(tarball, MANIFEST), coreVersionIn(directory))
  return problem === undefined ? [] : [problem]
}

function main(): void {
  const directory = tarballDirectory(process.argv[DIRECTORY_ARGUMENT])
  const problems: string[] = []
  for (const name of PUBLISHED_PACKAGES) {
    const tarball = packInto(directory, name)
    const found = [...problemsOf(name, tarball), ...peerProblems(name, tarball, directory)].map((problem) => `${name}: ${problem}`)
    if (found.length === 0) console.log(`${name}: ${tarball} is clean`)
    problems.push(...found)
  }
  if (problems.length > 0) throw new Error(`the packed tarballs are not clean:\n${problems.join('\n')}`)
}

main()
