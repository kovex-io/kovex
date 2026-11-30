// Child-process harness for dev-loader tests. The hooks live only in this process,
// so they never leak into the test runner. Each line on stdin is a generation: the
// entry is imported again under that generation, then "DONE <generation>" is printed.
// A line "LOADED <path>" asks the loader instead and prints "LOADED <path> true|false".
// Usage: node --import tsx dev-loader-runner.mjs <root> <entry-url>
import { registerHooks } from 'node:module'
import { createInterface } from 'node:readline'
import { installDevLoader } from '../../src/dev/loader.ts'

const DEREGISTER_ENV = 'KOVEX_DEREGISTER'
const UNFINISHED_HOOK_ENV = 'KOVEX_UNFINISHED_HOOK_SUFFIX'
const ESM_FORMAT = 'module'
const DONE_PREFIX = 'DONE'
const LOADED_PREFIX = 'LOADED '

const [root, entryUrl] = process.argv.slice(2)
let generation = 0
const unfinishedSuffix = process.env[UNFINISHED_HOOK_ENV]
// Registered before the dev loader, so the dev loader's next step answers an ES module without shortCircuit.
if (unfinishedSuffix) {
  registerHooks({
    load(url, context, next) {
      return url.endsWith(unfinishedSuffix) ? { format: ESM_FORMAT, source: 'export default 1' } : next(url, context)
    }
  })
}
const loader = installDevLoader({ root, generation: () => generation })
if (process.env[DEREGISTER_ENV] === '1') loader.deregister()

for await (const line of createInterface({ input: process.stdin })) {
  if (line.startsWith(LOADED_PREFIX)) {
    console.log(`${line} ${loader.hasLoaded(line.slice(LOADED_PREFIX.length))}`)
    continue
  }
  generation = Number(line)
  try {
    await import(entryUrl)
  } catch (error) {
    console.error(error instanceof Error ? error.stack : String(error))
  }
  console.log(`${DONE_PREFIX} ${generation}`)
}
