import { build as esbuild, type BuildOptions, type OutputFile, type Plugin } from 'esbuild'
import { gzipSync } from 'node:zlib'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { toError } from './errors.ts'
import { describeEsbuildErrors } from './esbuild-errors.ts'

const ENTRY_SOURCEFILE = 'kovex-entry.ts'
const IN_MEMORY_PLUGIN = 'kovex-in-memory-module'
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g
const ESCAPED = '\\$&'

export const BundleMessage = {
  failed: (detail: string) => `Bundling failed:\n${detail}`,
  noOutput: (outfile: string) => `Bundling produced no ${outfile}`
} as const

const REQUIRE_ALIAS = '__kovexRequire'
const COMMONJS_REQUIRE_BANNER = `import { createRequire as ${REQUIRE_ALIAS} } from 'node:module'; const require = ${REQUIRE_ALIAS}(import.meta.url);`

// The options every bundle shares; exported so a benchmark can override one and measure the difference.
// Nothing is written by esbuild: the files are written here, only after the whole bundle succeeded.
export const BUNDLE_OPTIONS = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  keepNames: false,
  sourcemap: 'linked',
  legalComments: 'none',
  banner: { js: COMMONJS_REQUIRE_BANNER },
  write: false,
  logLevel: 'silent'
} as const satisfies BuildOptions

/** The bundle written, with its size in bytes and gzipped. */
export interface BundleResult {
  outfile: string
  bytes: number
  gzipBytes: number
}

export interface InMemoryModule {
  readonly path: string
  readonly contents: string
}

export interface BundleOptions {
  entrySource: string
  resolveDir: string
  outfile: string
  minify?: boolean
  /** A module bundled from memory as if the file were at its path, so no half-made file has to exist on disk. */
  inMemoryModule?: InMemoryModule
  /**
   * Where the files are written when it is not the outfile's directory. Paths inside the output still describe
   * outfile, so the files can be moved there afterwards.
   */
  writeDir?: string
}

function exactly(path: string): RegExp {
  return new RegExp(`^${path.replace(REGEX_SPECIAL, ESCAPED)}$`)
}

function inMemoryPlugin(module: InMemoryModule): Plugin {
  const filter = exactly(module.path)
  return {
    name: IN_MEMORY_PLUGIN,
    setup(build) {
      build.onResolve({ filter }, () => ({ path: module.path }))
      build.onLoad({ filter }, () => ({ contents: module.contents, loader: 'js' }))
    }
  }
}

async function bundleInMemory(options: BundleOptions): Promise<readonly OutputFile[]> {
  const { entrySource, resolveDir, outfile, minify = true, inMemoryModule } = options
  try {
    const result = await esbuild({
      ...BUNDLE_OPTIONS,
      stdin: { contents: entrySource, resolveDir, sourcefile: ENTRY_SOURCEFILE, loader: 'ts' },
      plugins: inMemoryModule === undefined ? [] : [inMemoryPlugin(inMemoryModule)],
      minify,
      outfile
    })
    return result.outputFiles
  } catch (error: unknown) {
    throw new Error(BundleMessage.failed(describeEsbuildErrors(error) ?? toError(error).message), { cause: error })
  }
}

/** Bundles an entry given as source into one ESM file for Node, with a linked source map, and writes it. */
export async function bundleEntry(options: BundleOptions): Promise<BundleResult> {
  const { outfile } = options
  const files = await bundleInMemory(options)
  const bundle = files.find((file) => file.path === outfile)
  if (bundle === undefined) throw new Error(BundleMessage.noOutput(outfile))

  const writeDir = options.writeDir ?? dirname(outfile)
  mkdirSync(writeDir, { recursive: true })
  for (const file of files) writeFileSync(join(writeDir, basename(file.path)), file.contents)

  return { outfile, bytes: bundle.contents.length, gzipBytes: gzipSync(bundle.contents).length }
}
