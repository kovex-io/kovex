// Loaded with --import: writes every module URL the process resolves to stderr, so a test can see what a command loads.
import { registerHooks } from 'node:module'

const RESOLVED_PREFIX = 'RESOLVED '

registerHooks({
  resolve(specifier, context, next) {
    const resolved = next(specifier, context)
    process.stderr.write(`${RESOLVED_PREFIX}${resolved.url}\n`)
    return resolved
  }
})
