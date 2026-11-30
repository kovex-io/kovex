import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript-ast'
import { present, record, text } from '../../../test-support/values.ts'
import { BuiltDeclarationsMessage, DIST_DIRECTORY, INTERNAL_ENTRY, PACKAGE_DIRECTORY, staleDeclarations } from './helpers/built-declarations.ts'

const TYPES_CONDITION = 'types'

// Names a public signature reaches that a user never writes, so they stay unexported: type-level checks, the
// constants behind a `typeof`, an alias target whose alias is exported, and the own server's internals (that entry is
// frozen separately).
const UNEXPORTED_BY_DESIGN = [
  'Algorithm',
  'Connection',
  'ConnectionConfig',
  'CtxFits',
  'HandlerFits',
  'HttpMinorVersion',
  'IsUnion',
  'JSON_FORMAT',
  'LOG_LEVELS',
  'MISMATCH',
  'NODE_TRANSPORT_LIMITS',
  'NODE_TRANSPORT_SETTINGS',
  'OPENAPI_VERSION',
  'PRETTY_FORMAT',
  'Path',
  'PlainBody',
  'Query',
  'ReturnFits',
  'Same',
  'StaticBody',
  'SuccessStatus',
  'TimerConfig',
  'UrlencodedFields'
]

const entryDeclarationFiles = (): string[] =>
  Object.entries(record(record(JSON.parse(readFileSync(path.join(PACKAGE_DIRECTORY, 'package.json'), 'utf8'))).exports))
    .filter(([subpath]) => subpath !== INTERNAL_ENTRY)
    .map(([, entry]) => path.join(PACKAGE_DIRECTORY, text(record(entry)[TYPES_CONDITION])))

const isPublicMember = (member: ts.ClassElement): boolean =>
  !(member.name !== undefined && ts.isPrivateIdentifier(member.name)) && !(ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Private)

/** Walks the published declarations from every entry and collects the package's own types they name but no entry exports. */
class PublicTypeWalker {
  readonly #checker: ts.TypeChecker
  readonly #exported = new Set<ts.Symbol>()
  readonly #visited = new Set<ts.Symbol>()
  readonly unexported = new Set<string>()

  constructor(program: ts.Program, files: readonly string[]) {
    this.#checker = program.getTypeChecker()
    const modules = files.map((file) => present(this.#checker.getSymbolAtLocation(present(program.getSourceFile(file)))))
    for (const symbol of modules.flatMap((module) => this.#checker.getExportsOfModule(module))) this.#exported.add(this.#resolve(symbol))
  }

  walk(): this {
    for (const symbol of this.#exported) this.#visitDeclarations(symbol)
    return this
  }

  #resolve(symbol: ts.Symbol): ts.Symbol {
    return symbol.flags & ts.SymbolFlags.Alias ? this.#checker.getAliasedSymbol(symbol) : symbol
  }

  #visitDeclarations(symbol: ts.Symbol): void {
    if (this.#visited.has(symbol)) return
    this.#visited.add(symbol)
    for (const declaration of ownDeclarations(symbol)) this.#visitDeclaration(declaration)
  }

  #visitDeclaration(declaration: ts.Declaration): void {
    if (ts.isClassDeclaration(declaration)) {
      for (const clause of declaration.heritageClauses ?? []) this.#visitNode(clause)
      for (const member of declaration.members.filter(isPublicMember)) this.#visitNode(member)
    } else if (ts.isVariableDeclaration(declaration)) {
      if (declaration.type !== undefined) this.#visitNode(declaration.type)
    } else {
      this.#visitNode(declaration)
    }
  }

  #visitNode(node: ts.Node): void {
    const name = referencedName(node)
    const symbol = name === undefined ? undefined : this.#checker.getSymbolAtLocation(name)
    if (symbol !== undefined) this.#visitReference(this.#resolve(symbol))
    ts.forEachChild(node, (child) => this.#visitNode(child))
  }

  #visitReference(symbol: ts.Symbol): void {
    if (ownDeclarations(symbol).length === 0 || symbol.flags & ts.SymbolFlags.TypeParameter) return
    if (!this.#exported.has(symbol)) this.unexported.add(symbol.name)
    this.#visitDeclarations(symbol)
  }
}

const ownDeclarations = (symbol: ts.Symbol): ts.Declaration[] =>
  (symbol.declarations ?? []).filter((declaration) => declaration.getSourceFile().fileName.startsWith(DIST_DIRECTORY))

function referencedName(node: ts.Node): ts.Node | undefined {
  if (ts.isTypeReferenceNode(node)) return node.typeName
  if (ts.isTypeQueryNode(node)) return node.exprName
  if (ts.isExpressionWithTypeArguments(node)) return node.expression
  return undefined
}

function unexportedNames(): string[] {
  const files = entryDeclarationFiles()
  const program = ts.createProgram(files, { strict: true, skipLibCheck: true, module: ts.ModuleKind.NodeNext, moduleResolution: ts.ModuleResolutionKind.NodeNext, types: ['node'] })
  return [...new PublicTypeWalker(program, files).walk().unexported].sort()
}

test('the published declarations this guard reads are built from the current src', () => {
  assert.deepEqual(staleDeclarations(), [], BuiltDeclarationsMessage.Stale)
})

test('every type a public signature names is exported from an entry, so an app can name it', () => {
  const unexported = unexportedNames()
  assert.deepEqual(unexported.filter((name) => !UNEXPORTED_BY_DESIGN.includes(name)), [])
  assert.deepEqual(UNEXPORTED_BY_DESIGN.filter((name) => !unexported.includes(name)), [], 'a name no public signature reaches leaves the list')
})

const CTX_DECLARATION_FILE = path.join(DIST_DIRECTORY, 'context', 'ctx.d.ts')
const CTX_CLASS = 'Ctx'
const PIPELINE_ONLY_CTX_MEMBERS = ['claim', 'adopt']

function publishedMemberNames(file: string, className: string): string[] {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
  const declaration = present(source.statements.filter(ts.isClassDeclaration).find((node) => node.name?.text === className))
  return declaration.members.flatMap((member) => (member.name === undefined ? [] : [member.name.getText(source)]))
}

test('the published Ctx declaration has no claim or adopt', () => {
  const members = publishedMemberNames(CTX_DECLARATION_FILE, CTX_CLASS)
  assert.deepEqual(PIPELINE_ONLY_CTX_MEMBERS.filter((name) => members.includes(name)), [])
})
