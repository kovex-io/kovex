// Prints where the release stands and, in a workflow, writes it to the step outputs.
// Outputs: has_changesets, version, tag, to_publish (package names separated by spaces), tag_exists.
import { appendFileSync } from 'node:fs'
import { outputLines, releaseState } from './release-plan.ts'
import { releaseFacts } from './repository.ts'

function main(): void {
  const lines = outputLines(releaseState(releaseFacts()))
  for (const line of lines) console.log(line)
  const outputFile = process.env.GITHUB_OUTPUT
  if (outputFile !== undefined) appendFileSync(outputFile, `${lines.join('\n')}\n`)
}

main()
