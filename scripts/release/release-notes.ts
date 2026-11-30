// Prints the changelog text of the current version of both packages: the body of the release pull request and of the GitHub Release.
import { releaseNotes, sharedVersion } from './release-plan.ts'
import { packageChangelogs, packageVersions } from './repository.ts'

function main(): void {
  console.log(releaseNotes(packageChangelogs(), sharedVersion(packageVersions())))
}

main()
