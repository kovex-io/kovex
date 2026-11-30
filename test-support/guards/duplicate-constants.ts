import ts from 'typescript-ast'
import { parseSource } from './parse.ts'

export interface ConstantDeclaration {
  readonly name: string
  readonly value: string
}

export interface DuplicateConstant extends ConstantDeclaration {
  readonly files: string[]
}

export interface SourceText {
  readonly file: string
  readonly text: string
}

const UPPER_SNAKE_CASE = /^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/
const KEY_SEPARATOR = '\0'

function isLiteralValue(node: ts.Expression): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral | ts.NumericLiteral {
  return ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)
}

function declarationOf(declaration: ts.VariableDeclaration): ConstantDeclaration | undefined {
  const { name, initializer } = declaration
  if (!ts.isIdentifier(name) || !UPPER_SNAKE_CASE.test(name.text)) return undefined
  if (initializer === undefined || !isLiteralValue(initializer)) return undefined
  return { name: name.text, value: initializer.text }
}

function isConstStatement(statement: ts.Statement): statement is ts.VariableStatement {
  return ts.isVariableStatement(statement) && (statement.declarationList.flags & ts.NodeFlags.Const) !== 0
}

// Only the top level: a constant inside a function is local to it and not a shared declaration.
export function findConstantDeclarations(sourceFile: ts.SourceFile): ConstantDeclaration[] {
  return sourceFile.statements
    .filter(isConstStatement)
    .flatMap((statement) => statement.declarationList.declarations.map(declarationOf))
    .filter((found): found is ConstantDeclaration => found !== undefined)
}

// One group per name and value, kept only when two or more files declare it.
export function duplicateConstants(files: readonly SourceText[]): DuplicateConstant[] {
  const groups = new Map<string, DuplicateConstant>()
  for (const { file, text } of files) {
    for (const { name, value } of findConstantDeclarations(parseSource(file, text))) {
      const key = `${name}${KEY_SEPARATOR}${value}`
      const group = groups.get(key) ?? { name, value, files: [] }
      group.files.push(file)
      groups.set(key, group)
    }
  }
  return [...groups.values()].filter((group) => group.files.length > 1)
}
