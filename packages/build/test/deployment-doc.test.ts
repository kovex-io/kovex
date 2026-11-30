import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const DEPLOYMENT_DOC = fileURLToPath(new URL('../../../docs/deployment.md', import.meta.url))
const EXAMPLE_DOCKERFILE = fileURLToPath(new URL('../../../examples/docker/Dockerfile', import.meta.url))
const FIRST_DOCKERFILE_BLOCK = /```dockerfile\n([\s\S]*?)```/

test('the Dockerfile in docs/deployment.md is the example Dockerfile', () => {
  const block = FIRST_DOCKERFILE_BLOCK.exec(readFileSync(DEPLOYMENT_DOC, 'utf8'))?.[1]
  assert.equal(block?.trimEnd(), readFileSync(EXAMPLE_DOCKERFILE, 'utf8').trimEnd())
})
