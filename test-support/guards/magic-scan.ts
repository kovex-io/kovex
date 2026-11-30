const ALLOWED_NUMBERS = /^(0|1)$/
const BARE_NAMED_CONSTANT =
  /^\s*(export\s+)?const\s+[A-Z][A-Z0-9_]*(\s*:\s*[^=]+)?\s*=\s*(-?[\d_.]+n?|0[xXbBoO][\da-fA-F_]+)\s*$/

const BLOCK_COMMENT = /\/\*[\s\S]*?\*\//g
const LINE_COMMENT = /(^|[^:'"`])\/\/.*$/gm
const IMPORT_OR_REEXPORT = /^\s*(?:import|export)\b[^\n;]*?from\s+['"][^'"]+['"]/gm
const REGEX_LITERAL = /(?<=[=(:,!&|?{};[]|\breturn)\s*\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/[a-z]*/g
const REGEX_QUANTIFIER = /\{(\d+)(?:,(\d*))?\}/g
const TEMPLATE_LITERAL = /`(?:\\.|[^`\\])*`/g
const TEMPLATE_EXPRESSION = /\$\{([^}]*)\}/g
const STRING_LITERAL = /(['"])(?:\\.|(?!\1)[^\\\n])*\1/g
const NUMBER = /(?<![\w.$#])(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d+)?(?:[eE][+-]?\d+)?n?|\.\d+)(?![\w.])/g

export const withoutComments = (source: string): string =>
  source.replace(BLOCK_COMMENT, '').replace(LINE_COMMENT, '$1')

export const withoutModuleStatements = (source: string): string => source.replace(IMPORT_OR_REEXPORT, '')

const keepOnlyTemplateExpressions = (template: string): string => {
  const expressions = [...template.matchAll(TEMPLATE_EXPRESSION)].map((found) => `(${found[1]})`)
  return `""${expressions.map((expression) => ` + ${expression}`).join('')}`
}

function regexQuantifierNumbers(source: string): string[] {
  const found: string[] = []
  for (const literal of source.matchAll(REGEX_LITERAL)) {
    for (const quantifier of literal[0].matchAll(REGEX_QUANTIFIER)) {
      for (const count of [quantifier[1], quantifier[2]]) {
        if (count !== undefined && count !== '' && !ALLOWED_NUMBERS.test(count)) found.push(`regex quantifier {${quantifier[0].slice(1, -1)}}`)
      }
    }
  }
  return found
}

export function findMagicNumbers(source: string): string[] {
  const code = withoutModuleStatements(withoutComments(source))
  const offenders = regexQuantifierNumbers(code)
  const lines = code
    .replace(REGEX_LITERAL, ' ')
    .replace(TEMPLATE_LITERAL, keepOnlyTemplateExpressions)
    .replace(STRING_LITERAL, '""')
    .split('\n')
  for (const line of lines) {
    if (BARE_NAMED_CONSTANT.test(line)) continue
    for (const found of line.matchAll(NUMBER)) {
      if (!ALLOWED_NUMBERS.test(found[0])) offenders.push(`${line.trim()}  <${found[0]}>`)
    }
  }
  return offenders
}

export function stringLiteralContents(source: string): string[] {
  const code = withoutModuleStatements(withoutComments(source))
  return [...code.matchAll(new RegExp(`${TEMPLATE_LITERAL.source}|${STRING_LITERAL.source}`, 'g'))]
    .map((found) => found[0].slice(1, -1))
}
