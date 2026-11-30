import ts from 'typescript-ast'

export const MAX_FUNCTION_LINES = 20

export interface MeasuredFunction {
  readonly name: string
  readonly lines: number
  readonly startLine: number
}

const ANONYMOUS = '<anonymous>'
const DEFAULT_EXPORT = '<default>'
const CALLBACK_PREFIX = '<callback of '
const CALLBACK_SUFFIX = '>'
const DUPLICATE_SEPARATOR = '#'
const FIRST_OCCURRENCE = 1
const LINE_OFFSET = 1

// A function "owns" a name when it is the initializer of a declaration (variable, property, property assignment).
function nameFromDeclaration(node: ts.Node, sourceFile: ts.SourceFile): string | undefined {
  const parent = node.parent
  if (parent === undefined) return undefined
  if (ts.isVariableDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isPropertyAssignment(parent)) {
    return ts.isIdentifier(parent.name) || ts.isPrivateIdentifier(parent.name) ? parent.name.text : parent.name.getText(sourceFile)
  }
  return undefined
}

// The name of the variable (or class) that holds the object literal, so Validation.install is clear, not <object>.install.
function ownerName(node: ts.Node, sourceFile: ts.SourceFile): string {
  let current: ts.Node | undefined = node.parent
  while (current !== undefined) {
    if (ts.isClassLike(current) && current.name !== undefined) return current.name.text
    if (ts.isVariableDeclaration(current) && ts.isIdentifier(current.name)) return current.name.text
    if (ts.isPropertyDeclaration(current) || ts.isPropertyAssignment(current)) return nameFromDeclaration(current, sourceFile) ?? ANONYMOUS
    current = current.parent
  }
  return ANONYMOUS
}

function memberName(member: ts.MethodDeclaration | ts.GetAccessorDeclaration | ts.SetAccessorDeclaration, sourceFile: ts.SourceFile): string {
  const name = member.name
  if (ts.isIdentifier(name)) return name.text
  if (ts.isPrivateIdentifier(name)) return `#${name.text.slice(1)}`
  return name.getText(sourceFile)
}

function isArgument(node: ts.Node): boolean {
  const parent = node.parent
  if (parent === undefined || !(ts.isCallExpression(parent) || ts.isNewExpression(parent))) return false
  return parent.arguments?.some((argument) => argument === node) ?? false
}

function callbackName(node: ts.Node, sourceFile: ts.SourceFile): string {
  const call = node.parent
  if (!ts.isCallExpression(call) && !ts.isNewExpression(call)) return ANONYMOUS
  return `${CALLBACK_PREFIX}${call.expression.getText(sourceFile)}${CALLBACK_SUFFIX}`
}

function nameOf(node: ts.Node, sourceFile: ts.SourceFile): string {
  if (ts.isConstructorDeclaration(node)) return `${ownerName(node, sourceFile)}.constructor`
  if (ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) {
    const kind = ts.isGetAccessorDeclaration(node) ? 'get' : 'set'
    return `${ownerName(node, sourceFile)}.${kind} ${memberName(node, sourceFile)}`
  }
  if (ts.isMethodDeclaration(node)) {
    return `${ownerName(node, sourceFile)}.${memberName(node, sourceFile)}`
  }
  if (ts.isFunctionDeclaration(node)) {
    if (node.name !== undefined) return node.name.text
    return DEFAULT_EXPORT
  }
  if (isArgument(node)) return callbackName(node, sourceFile)
  return nameFromDeclaration(node, sourceFile) ?? ANONYMOUS
}

function isMeasured(node: ts.Node): node is ts.FunctionLikeDeclaration {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)) return node.body !== undefined
  if (ts.isGetAccessorDeclaration(node) || ts.isSetAccessorDeclaration(node)) return node.body !== undefined
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return nameFromDeclaration(node, node.getSourceFile()) !== undefined || isArgument(node)
  return false
}

// Length counts from the first token (leading comments and JSDoc are not code) to the closing brace.
function linesOf(node: ts.Node, sourceFile: ts.SourceFile): { startLine: number; lines: number } {
  const startLine = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line
  const endLine = sourceFile.getLineAndCharacterOfPosition(node.end).line
  return { startLine, lines: endLine - startLine + LINE_OFFSET }
}

export function measureFunctions(sourceFile: ts.SourceFile): MeasuredFunction[] {
  const measured: MeasuredFunction[] = []
  const seen = new Map<string, number>()
  const visit = (node: ts.Node): void => {
    if (isMeasured(node)) {
      const base = nameOf(node, sourceFile)
      const occurrence = (seen.get(base) ?? 0) + FIRST_OCCURRENCE
      seen.set(base, occurrence)
      const name = occurrence === FIRST_OCCURRENCE ? base : `${base}${DUPLICATE_SEPARATOR}${occurrence}`
      measured.push({ name, ...linesOf(node, sourceFile) })
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return measured
}
