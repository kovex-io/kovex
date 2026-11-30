import { readFileSync } from 'node:fs'

// package.json sits beside both src and dist, so the same path serves the source and the published build.
const MANIFEST_URL = new URL('../package.json', import.meta.url)

const VersionMessage = {
  missingVersion: (path: string): string => `${path} has no version`
} as const

function versionOf(manifest: unknown): string {
  if (typeof manifest === 'object' && manifest !== null && 'version' in manifest && typeof manifest.version === 'string') {
    return manifest.version
  }
  throw new TypeError(VersionMessage.missingVersion(MANIFEST_URL.pathname))
}

export const VERSION: string = versionOf(JSON.parse(readFileSync(MANIFEST_URL, 'utf8')))
