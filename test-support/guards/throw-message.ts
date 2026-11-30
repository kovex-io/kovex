import ts from 'typescript-ast'

export interface InlineThrowMessage {
  readonly line: number
}

const LINE_OFFSET = 1

function isInlineText(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)
}

function isInlineThrow(node: ts.Node): boolean {
  if (!ts.isThrowStatement(node) || !ts.isNewExpression(node.expression)) return false
  const [message] = node.expression.arguments ?? []
  return message !== undefined && isInlineText(message)
}

// A `throw new X('text')` carries its message inline; a message belongs in the catalogue of its module.
export function findInlineThrowMessages(sourceFile: ts.SourceFile): InlineThrowMessage[] {
  const hits: InlineThrowMessage[] = []
  const visit = (node: ts.Node): void => {
    if (isInlineThrow(node)) {
      hits.push({ line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + LINE_OFFSET })
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return hits
}
