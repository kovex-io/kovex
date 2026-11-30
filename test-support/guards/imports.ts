import ts from 'typescript-ast'
import { parseSource } from './parse.ts'

const REQUIRE = 'require'

function literalText(node: ts.Node | undefined): string[] {
  return node !== undefined && ts.isStringLiteralLike(node) ? [node.text] : []
}

function isDynamicImport(node: ts.CallExpression): boolean {
  return node.expression.kind === ts.SyntaxKind.ImportKeyword
}

function isRequire(node: ts.CallExpression): boolean {
  return ts.isIdentifier(node.expression) && node.expression.text === REQUIRE
}

function specifiersOf(node: ts.Node): string[] {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return literalText(node.moduleSpecifier)
  if (ts.isCallExpression(node) && (isDynamicImport(node) || isRequire(node))) return literalText(node.arguments[0])
  return []
}

// Every module a file names: static imports, export … from, import('literal') and require('literal'), in source order.
export function importSpecifiers(source: string, fileName: string): string[] {
  const found: string[] = []
  const visit = (node: ts.Node): void => {
    found.push(...specifiersOf(node))
    ts.forEachChild(node, visit)
  }
  visit(parseSource(fileName, source))
  return found
}
