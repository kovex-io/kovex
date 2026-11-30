import ts from 'typescript-ast'

// Test-only AST access: TypeScript 5 is aliased as typescript-ast because TypeScript 7 has no JavaScript AST API.
export class GuardParseError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GuardParseError'
  }
}

// transpileModule reports syntax errors through the public API; parseDiagnostics is internal to TypeScript.
export function parseSource(fileName: string, text: string): ts.SourceFile {
  const { diagnostics = [] } = ts.transpileModule(text, {
    fileName,
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ESNext, verbatimModuleSyntax: true }
  })
  const first = diagnostics[0]
  if (first !== undefined) {
    throw new GuardParseError(`${fileName}: ${ts.flattenDiagnosticMessageText(first.messageText, '\n')}`)
  }
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.ESNext, true, ts.ScriptKind.TS)
}
