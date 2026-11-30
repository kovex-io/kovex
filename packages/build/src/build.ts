import { mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { loadApp, type LoadedApp } from './load-app.ts'
import { collectManifest, type Manifest } from './manifest.ts'
import { generateEntry } from './entry.ts'
import { bundleEntry, type BundleResult } from './bundle.ts'
import { generateArtifacts, type ArtifactReportEntry } from './artifacts.ts'

const ARTIFACTS_FILE = 'artifacts.mjs'
const SERVER_FILE = 'server.mjs'
const MANIFEST_FILE = 'manifest.json'
const MANIFEST_INDENT = 2

// Every output file is written here first and moved into place only after the whole build succeeded, so a
// failed build never leaves new files beside old ones.
export const STAGING_PREFIX = '.kovex-build-'

export interface BuildDeps {
  loadApp: typeof loadApp
  bundle: typeof bundleEntry
}

const defaultBuildDeps: BuildDeps = { loadApp, bundle: bundleEntry }

function artifactsOf(app: LoadedApp, manifest: Manifest): { code: string; report: ArtifactReportEntry[] } {
  return generateArtifacts(manifest, { docsInfo: app.docsInfo, routes: app.routes(), securitySchemes: app.securitySchemes(), errors: app.errorContract() })
}

function publish(staging: string, outDir: string): void {
  for (const name of readdirSync(staging)) renameSync(join(staging, name), join(outDir, name))
}

export interface BuildOptions {
  /** The module whose default export is the app. */
  entry: string
  outDir: string
  /** Default true. */
  minify?: boolean
}

/** The files a build wrote, its manifest, which schemas got a fast path, and the bundle's size. */
export interface BuildResult {
  outfile: string
  manifestFile: string
  artifactsFile: string
  manifest: Manifest
  report: ArtifactReportEntry[]
  bytes: number
  gzipBytes: number
}

interface StagedBuild {
  readonly entry: string
  readonly outDir: string
  readonly staging: string
  readonly minify: boolean
  readonly manifest: Manifest
  readonly artifactsCode: string
}

async function buildStaged(staged: StagedBuild, deps: BuildDeps): Promise<BundleResult> {
  const { entry, outDir, staging } = staged
  const artifactsFile = join(outDir, ARTIFACTS_FILE)
  writeFileSync(join(staging, ARTIFACTS_FILE), staged.artifactsCode)
  const bundled = await deps.bundle({
    entrySource: generateEntry({ appModule: entry, artifactsModule: artifactsFile }),
    resolveDir: join(entry, '..'),
    outfile: join(outDir, SERVER_FILE),
    minify: staged.minify,
    inMemoryModule: { path: artifactsFile, contents: staged.artifactsCode },
    writeDir: staging
  })
  writeFileSync(join(staging, MANIFEST_FILE), JSON.stringify(staged.manifest, null, MANIFEST_INDENT))
  publish(staging, outDir)
  return bundled
}

/**
 * Loads the app from `entry`, compiles its validators and OpenAPI document, and bundles a server that starts it into
 * `outDir` (`server.mjs`, `artifacts.mjs`, `manifest.json`). A failed build adds no file to `outDir`.
 */
export async function build(options: BuildOptions, deps: BuildDeps = defaultBuildDeps): Promise<BuildResult> {
  const entry = resolve(options.entry)
  const app = await deps.loadApp(entry)
  let built: BuildResult
  try {
    built = await buildLoaded(app, { ...options, entry, outDir: resolve(options.outDir) }, deps)
  } catch (error: unknown) {
    // The build error is the one the caller needs; a close failure after it is dropped so it cannot replace it.
    await app.close().catch(() => undefined)
    throw error
  }
  await app.close()
  return built
}

async function buildLoaded(app: LoadedApp, options: BuildOptions, deps: BuildDeps): Promise<BuildResult> {
  const { entry, outDir } = options
  const manifest = collectManifest(app)
  const { code, report } = artifactsOf(app, manifest)

  mkdirSync(outDir, { recursive: true })
  const staging = mkdtempSync(join(outDir, STAGING_PREFIX))
  try {
    const bundled = await buildStaged({ entry, outDir, staging, minify: options.minify ?? true, manifest, artifactsCode: code }, deps)
    return { ...bundled, manifestFile: join(outDir, MANIFEST_FILE), artifactsFile: join(outDir, ARTIFACTS_FILE), manifest, report }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}
