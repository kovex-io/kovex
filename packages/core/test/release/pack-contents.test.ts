import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript-ast'
import { isJsonObject, parseManifest } from '../../../../scripts/release/example-versions.ts'
import {
  internalDeclarationProblem,
  internalDeclarationProblems,
  PACK_RULES,
  packageEntries,
  peerDependencyProblem,
  packProblems,
  REPOSITORY_CONDITION,
  repositoryConditionProblems,
  shebangProblem,
  unshippedConditionProblems,
  withEntryFiles
} from '../../../../scripts/release/pack-contents.ts'
import { BuiltDeclarationsMessage, INTERNAL_ENTRY, PACKAGE_DIRECTORY, staleDeclarations } from '../helpers/built-declarations.ts'

const MANIFEST = JSON.stringify({
  exports: {
    '.': { import: './dist/index.js', types: './dist/index.d.ts' },
    './server': { import: './dist/server/index.js', types: './dist/server/index.d.ts' }
  }
})
const CORE = withEntryFiles(PACK_RULES['@kovex/core'], MANIFEST)
const BUILD = withEntryFiles(PACK_RULES['@kovex/build'], MANIFEST)
const CLEAN = ['package.json', 'README.md', 'LICENSE', 'dist/index.js', 'dist/index.d.ts', 'dist/server/index.js', 'dist/server/index.d.ts', 'dist/app/app.js']

test('a tarball of manifest, README, LICENSE and dist has no problems', () => {
  assert.deepEqual(packProblems(CLEAN, CORE), [])
})

test('a changelog is allowed', () => {
  assert.deepEqual(packProblems([...CLEAN, 'CHANGELOG.md'], CORE), [])
})

for (const stray of ['src/index.ts', 'test/app.test.ts', 'tsconfig.build.json', '.env']) {
  test(`${stray} in the tarball is a problem that names it`, () => {
    assert.deepEqual(packProblems([...CLEAN, stray], CORE), [`unexpected file: ${stray}`])
  })
}

test('a .tsbuildinfo is refused even under dist', () => {
  assert.deepEqual(packProblems([...CLEAN, 'dist/tsconfig.build.tsbuildinfo'], CORE), ['unexpected file: dist/tsconfig.build.tsbuildinfo'])
})

test('a missing required file is named', () => {
  const files = CLEAN.filter((file) => file !== 'dist/index.d.ts')
  assert.deepEqual(packProblems(files, CORE), ['missing file: dist/index.d.ts'])
})

test("a tarball missing one entry's dist file is reported", () => {
  const files = CLEAN.filter((file) => file !== 'dist/server/index.js')
  assert.deepEqual(packProblems(files, CORE), ['missing file: dist/server/index.js'])
})

test('@kovex/build must ship the CLI', () => {
  assert.deepEqual(packProblems(CLEAN, BUILD), ['missing file: dist/cli.js'])
  assert.equal(BUILD.shebangFile, 'dist/cli.js')
})

test('a CLI file without the node shebang is a problem', () => {
  assert.equal(shebangProblem('dist/cli.js', '#!/usr/bin/env node\nimport x from "y"\n'), undefined)
  assert.equal(shebangProblem('dist/cli.js', 'import x from "y"\n'), 'dist/cli.js does not start with "#!/usr/bin/env node"')
})

const SOURCE_FILE = 'src/index.ts'
const OTHER_CONDITION = 'source'
const CONDITION_FILES = ['package.json', 'dist/index.js', 'dist/index.d.ts']
const DECLARATION_FILE = 'dist/app/session.d.ts'
const CLEAN_DECLARATION = 'export declare class A {\n    beginLogin(): void;\n}\n'
const INTERNAL_DECLARATION = 'export declare class A {\n    /** @internal */\n    beginLogin(): void;\n}\n'

function manifestWith(condition: string): string {
  return JSON.stringify({ exports: { '.': { [condition]: `./${SOURCE_FILE}`, types: './dist/index.d.ts', import: './dist/index.js' } } })
}

test('check-pack refuses a package whose export condition targets an unshipped file', () => {
  assert.deepEqual(unshippedConditionProblems(manifestWith(OTHER_CONDITION), CONDITION_FILES), [
    `exports["."]["${OTHER_CONDITION}"] targets ${SOURCE_FILE}, which is not in the tarball`
  ])
})

test('a condition whose target is in the tarball is not a problem', () => {
  assert.deepEqual(unshippedConditionProblems(manifestWith(OTHER_CONDITION), [...CONDITION_FILES, SOURCE_FILE]), [])
})

test('internalDeclarationProblem names a declaration that holds an @internal member', () => {
  assert.equal(internalDeclarationProblem(DECLARATION_FILE, CLEAN_DECLARATION), undefined)
  assert.equal(internalDeclarationProblem(DECLARATION_FILE, INTERNAL_DECLARATION), `${DECLARATION_FILE} holds an @internal member`)
})

test('only declaration files are searched for an @internal member', () => {
  const contents: Record<string, string> = { [DECLARATION_FILE]: INTERNAL_DECLARATION, 'dist/app/session.js': INTERNAL_DECLARATION }
  const read = (file: string): string => contents[file] ?? ''
  assert.deepEqual(internalDeclarationProblems(Object.keys(contents), read), [`${DECLARATION_FILE} holds an @internal member`])
})

const ALWAYS_EXPORTED = 'Kovex'
// Names the 0.1 API freeze took out of the supported entries; bringing one back is a deliberate edit here.
const WITHDRAWN_NAMES = [
  'ArtifactStore', 'ControllerMeta', 'ErrorToReply', 'InterceptorEntry', 'Pipeline', 'RouteDef', 'RouteMatch', 'RouteTable', 'Router',
  'artifactMismatches', 'composePipeline', 'createContainerProbe', 'defaultLimits', 'defaultReplyConverters', 'getControllerMeta', 'missingCapabilities'
]

function declaredExports(file: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  return source.statements
    .filter(ts.isExportDeclaration)
    .flatMap((statement) => (statement.exportClause !== undefined && ts.isNamedExports(statement.exportClause) ? [...statement.exportClause.elements] : []))
    .map((element) => element.name.text)
}

test('the published declarations of the supported entries export none of the withdrawn names', () => {
  assert.deepEqual(staleDeclarations(), [], BuiltDeclarationsMessage.Stale)
  const manifest = readFileSync(path.join(PACKAGE_DIRECTORY, 'package.json'), 'utf8')
  const exported = packageEntries(manifest)
    .filter((entry) => entry.subpath !== INTERNAL_ENTRY)
    .flatMap((entry) => declaredExports(path.join(PACKAGE_DIRECTORY, entry.typesFile)))
  assert.ok(exported.includes(ALWAYS_EXPORTED))
  assert.deepEqual(WITHDRAWN_NAMES.filter((name) => exported.includes(name)), [])
})

const CORE_VERSION = '0.1.0'
const peerManifest = (peers: Record<string, string>, dependencies: Record<string, string> = {}): string => JSON.stringify({ dependencies, peerDependencies: peers })

test('@kovex/build declares @kovex/core as a peer dependency at the packed version', () => {
  assert.equal(peerDependencyProblem(peerManifest({ '@kovex/core': CORE_VERSION }), CORE_VERSION), undefined)
  assert.equal(
    peerDependencyProblem(peerManifest({ '@kovex/core': '0.0.9' }), CORE_VERSION),
    `peerDependencies["@kovex/core"] is 0.0.9, expected ${CORE_VERSION}`
  )
  assert.equal(
    peerDependencyProblem(peerManifest({}), CORE_VERSION),
    `peerDependencies["@kovex/core"] is undefined, expected ${CORE_VERSION}`
  )
  assert.equal(
    peerDependencyProblem(peerManifest({ '@kovex/core': CORE_VERSION }, { '@kovex/core': CORE_VERSION }), CORE_VERSION),
    'dependencies["@kovex/core"] must not be set next to the peer dependency'
  )
})

test('check-pack refuses a packed manifest that still carries the repository condition', () => {
  assert.deepEqual(repositoryConditionProblems(manifestWith(REPOSITORY_CONDITION)), [`exports["."] still has the ${REPOSITORY_CONDITION} condition`])
  assert.deepEqual(repositoryConditionProblems(manifestWith(OTHER_CONDITION)), [])
})

const PACKAGE_MANIFESTS = ['packages/core/package.json', 'packages/build/package.json']
const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url))

for (const manifestPath of PACKAGE_MANIFESTS) {
  test(`${manifestPath} publishes its exports without the ${REPOSITORY_CONDITION} condition`, () => {
    const text = readFileSync(`${REPO_ROOT}${manifestPath}`, 'utf8')
    const manifest = parseManifest(text)
    const withoutCondition = parseManifest(JSON.stringify(manifest, (key, value) => (key === REPOSITORY_CONDITION ? undefined : value)))
    const publishConfig = manifest.publishConfig
    assert.ok(isJsonObject(publishConfig))
    assert.deepEqual(publishConfig.exports, withoutCondition.exports)
  })
}
