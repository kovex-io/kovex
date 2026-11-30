import ts from 'typescript-ast'

export interface ExitHit {
  readonly line: number
  readonly text: string
}

const PROCESS = 'process'
const EXIT = 'exit'
const EXIT_CODE = 'exitCode'
const GLOBAL_THIS = 'globalThis'
const LINE_OFFSET = 1
const WATCHED_EXIT_MEMBERS: readonly string[] = [EXIT, EXIT_CODE]

// `globalThis.process` is the same object as `process`.
function isProcessReference(node: ts.Node): boolean {
  if (ts.isIdentifier(node)) return node.text === PROCESS
  return ts.isPropertyAccessExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === GLOBAL_THIS && node.name.text === PROCESS
}

// `process.x` and `process['x']`. An injected port such as this.#process is the sanctioned route.
function memberName(node: ts.Node): string | undefined {
  if (ts.isPropertyAccessExpression(node) && isProcessReference(node.expression)) return node.name.text
  if (ts.isElementAccessExpression(node) && isProcessReference(node.expression) && ts.isStringLiteralLike(node.argumentExpression)) return node.argumentExpression.text
  return undefined
}

function isProcessMember(node: ts.Node, member: string): boolean {
  return memberName(node) === member
}

// `const { exit } = process` takes the member out without a property access.
function destructuredMembers(node: ts.Node): string[] {
  if (!ts.isVariableDeclaration(node) || node.initializer === undefined || !isProcessReference(node.initializer) || !ts.isObjectBindingPattern(node.name)) return []
  return node.name.elements.map((element) => (element.propertyName ?? element.name).getText())
}

export function findProcessExits(sourceFile: ts.SourceFile): ExitHit[] {
  const hits: ExitHit[] = []
  const record = (node: ts.Node): void => {
    const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + LINE_OFFSET
    hits.push({ line, text: node.getText(sourceFile) })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isProcessMember(node.expression, EXIT)) record(node)
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isProcessMember(node.left, EXIT_CODE)) record(node)
    const taken = destructuredMembers(node)
    if (WATCHED_EXIT_MEMBERS.some((member) => taken.includes(member))) record(node)
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return hits
}

// Reads of process.<member> for the given members, such as env or stdout.
export function findProcessMembers(sourceFile: ts.SourceFile, members: readonly string[]): ExitHit[] {
  const hits: ExitHit[] = []
  const visit = (node: ts.Node): void => {
    if (members.some((member) => isProcessMember(node, member))) {
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + LINE_OFFSET
      hits.push({ line, text: node.getText(sourceFile) })
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return hits
}
