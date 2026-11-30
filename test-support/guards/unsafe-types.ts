import ts from 'typescript-ast'

// Each rule names one way of escaping the type system (docs/GUIDELINES.md section 4).
export const UnsafeRule = {
  Any: 'any',
  DoubleAssertion: 'as-unknown-as',
  Assertion: 'as-assertion',
  NonNull: 'non-null',
  TsIgnore: 'ts-ignore',
  TsExpectError: 'ts-expect-error',
  BannedType: 'banned-type',
  UnknownReturn: 'unknown-return',
  UnknownMember: 'unknown-member'
} as const
export type UnsafeRule = (typeof UnsafeRule)[keyof typeof UnsafeRule]

export interface UnsafeFinding {
  readonly rule: UnsafeRule
  readonly line: number
}

export interface UnsafeOptions {
  readonly isTestFile: boolean
}

const BANNED_TYPE_NAMES: ReadonlySet<string> = new Set(['Function'])
const TS_IGNORE = /@ts-(?:ignore|nocheck)\b/
const TS_EXPECT_ERROR = /@ts-expect-error\b/
const EXPECT_ERROR_WITH_REASON = /@ts-expect-error\s*:?\s*\S/
const LINE_OFFSET = 1

function lineOf(node: ts.Node, sourceFile: ts.SourceFile): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + LINE_OFFSET
}

function isUnknownKeyword(node: ts.Node | undefined): boolean {
  return node !== undefined && node.kind === ts.SyntaxKind.UnknownKeyword
}

function isEmptyTypeLiteral(node: ts.TypeNode): boolean {
  return ts.isTypeLiteralNode(node) && node.members.length === 0
}

function typeFindings(node: ts.Node, sourceFile: ts.SourceFile): UnsafeFinding[] {
  const line = lineOf(node, sourceFile)
  if (node.kind === ts.SyntaxKind.AnyKeyword) return [{ rule: UnsafeRule.Any, line }]
  if (node.kind === ts.SyntaxKind.ObjectKeyword) return [{ rule: UnsafeRule.BannedType, line }]
  if (ts.isTypeLiteralNode(node) && isEmptyTypeLiteral(node)) return [{ rule: UnsafeRule.BannedType, line }]
  if (ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) && BANNED_TYPE_NAMES.has(node.typeName.text)) {
    return [{ rule: UnsafeRule.BannedType, line }]
  }
  return []
}

function isDoubleAssertion(node: ts.AsExpression): boolean {
  return ts.isAsExpression(node.expression) && isUnknownKeyword(node.expression.type)
}

// The inner `x as unknown` of a double assertion: its outer half is already reported.
function isInnerHalf(node: ts.AsExpression): boolean {
  return ts.isAsExpression(node.parent) && isDoubleAssertion(node.parent)
}

function assertionFindings(node: ts.AsExpression, line: number): UnsafeFinding[] {
  if (isDoubleAssertion(node)) return [{ rule: UnsafeRule.DoubleAssertion, line }]
  if (ts.isConstTypeReference(node.type) || isInnerHalf(node)) return []
  return [{ rule: UnsafeRule.Assertion, line }]
}

function expressionFindings(node: ts.Node, sourceFile: ts.SourceFile): UnsafeFinding[] {
  const line = lineOf(node, sourceFile)
  if (ts.isAsExpression(node)) return assertionFindings(node, line)
  if (ts.isTypeAssertionExpression(node)) return [{ rule: UnsafeRule.Assertion, line }]
  if (ts.isNonNullExpression(node)) return [{ rule: UnsafeRule.NonNull, line }]
  return []
}

// Declared return type unknown, or Promise<unknown>.
function returnFindings(node: ts.Node, sourceFile: ts.SourceFile): UnsafeFinding[] {
  if (!ts.isFunctionLike(node) || node.type === undefined) return []
  const returned = node.type
  const promised = ts.isTypeReferenceNode(returned) && ts.isIdentifier(returned.typeName) && returned.typeName.text === 'Promise'
    ? returned.typeArguments?.[0]
    : undefined
  if (isUnknownKeyword(returned) || isUnknownKeyword(promised)) return [{ rule: UnsafeRule.UnknownReturn, line: lineOf(node, sourceFile) }]
  return []
}

function unknownMemberFindings(node: ts.Node, line: number): UnsafeFinding[] {
  const typed = ts.isPropertyDeclaration(node) || ts.isPropertySignature(node)
  return typed && isUnknownKeyword(node.type) ? [{ rule: UnsafeRule.UnknownMember, line }] : []
}

function memberFindings(node: ts.Node, sourceFile: ts.SourceFile): UnsafeFinding[] {
  const line = lineOf(node, sourceFile)
  if (ts.isPropertyDeclaration(node) && node.exclamationToken !== undefined) return [{ rule: UnsafeRule.NonNull, line }, ...unknownMemberFindings(node, line)]
  return unknownMemberFindings(node, line)
}

function commentFindings(text: string, options: UnsafeOptions): UnsafeFinding[] {
  return text.split('\n').flatMap((content, index): UnsafeFinding[] => {
    const line = index + LINE_OFFSET
    if (TS_IGNORE.test(content)) return [{ rule: UnsafeRule.TsIgnore, line }]
    if (!TS_EXPECT_ERROR.test(content)) return []
    const allowed = options.isTestFile && EXPECT_ERROR_WITH_REASON.test(content)
    return allowed ? [] : [{ rule: UnsafeRule.TsExpectError, line }]
  })
}

export function findUnsafeTypes(sourceFile: ts.SourceFile, options: UnsafeOptions): UnsafeFinding[] {
  const found: UnsafeFinding[] = [...commentFindings(sourceFile.getFullText(), options)]
  const visit = (node: ts.Node): void => {
    found.push(...typeFindings(node, sourceFile), ...expressionFindings(node, sourceFile), ...returnFindings(node, sourceFile), ...memberFindings(node, sourceFile))
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return found
}
