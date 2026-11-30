// Publishes the tarballs in a directory that are not on npm yet, `@kovex/core` first. Names and versions are read
// from the tarballs, so what is checked is what is uploaded.
// Usage: node scripts/release/publish-packages.ts <directory holding the tarballs> <latest|dev>
// Authentication is npm trusted publishing: this only works inside the publish workflow.
import { execFileSync } from 'node:child_process'
import { DistTag, PublishKind, publishPlan } from './release-plan.ts'
import type { PublishedPackage } from './pack-contents.ts'
import { publishedOnNpm, tarballVersions } from './repository.ts'
import { findTarball, PUBLISHED_PACKAGES } from './tarballs.ts'

const DIRECTORY_ARGUMENT = 2
const TAG_ARGUMENT = 3
const USAGE = 'usage: publish-packages.ts <directory holding the tarballs> <latest|dev>'

function distTag(argument: string | undefined): DistTag {
  if (argument === DistTag.Latest || argument === DistTag.Dev) return argument
  throw new Error(USAGE)
}

function publish(directory: string, name: PublishedPackage, tag: DistTag): void {
  execFileSync('npm', ['publish', findTarball(directory, name), '--tag', tag, '--access', 'public'], { stdio: 'inherit' })
}

function main(): void {
  const directory = process.argv[DIRECTORY_ARGUMENT]
  if (directory === undefined) throw new Error(USAGE)
  const tag = distTag(process.argv[TAG_ARGUMENT])
  const plan = publishPlan(tarballVersions(directory), tag, publishedOnNpm)
  if (plan.kind === PublishKind.Nothing) { console.log(plan.reason); return }
  for (const name of PUBLISHED_PACKAGES.filter((candidate) => plan.names.includes(candidate))) publish(directory, name, tag)
}

main()
