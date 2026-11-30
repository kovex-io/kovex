import { PROTOTYPE_KEYS, type PrepareNode } from './leaves.ts'

// Names for the variables of one emitted function. One per emitPrepare call, so the same node always emits the same source.
interface EmitContext {
  nextName(prefix: string): string
}

function createEmitContext(): EmitContext {
  let count = 0
  return { nextName: (prefix) => `${prefix}_${count++}` }
}

export const EmitMessage = {
  rootNotObject: 'Root node must be object',
  unsupportedNode: (kind: string): string => `Unsupported prepare node: ${kind}`,
  unsupportedArrayItem: (kind: string): string => `Unsupported array item kind: ${kind}`,
  arrayItemMissing: 'Array item schema is missing'
} as const

const NESTED_COERCE = false
const INDENT = '  '

const indented = (lines: readonly string[]): string[] => lines.map((line) => `${INDENT}${line}`)

export function emitPrepare(node: PrepareNode, coerce: boolean): string {
  if (node.kind !== 'object') {
    throw new Error(EmitMessage.rootNotObject)
  }
  const context = createEmitContext()
  const out = context.nextName('out')
  return [
    '(function(input) {',
    ...indented(objectLines(node, 'input', out, coerce, context)),
    `  return ${out};`,
    '})'
  ].join('\n')
}

// The result is what the generic path returns: an object of the input's prototype kind (none for a query or
// params object, Object.prototype for a parsed body). Any other input is left to the generic path.
function createLines(read: string, out: string, context: EmitContext): string[] {
  const proto = context.nextName('proto')
  return [
    `if (${read} === null || typeof ${read} !== "object" || Array.isArray(${read})) return undefined;`,
    `const ${proto} = Object.getPrototypeOf(${read});`,
    `if (${proto} !== null && ${proto} !== Object.prototype) return undefined;`,
    `const ${out} = ${proto} === null ? Object.create(null) : {};`
  ]
}

function objectLines(node: PrepareNode, read: string, out: string, coerce: boolean, context: EmitContext): string[] {
  return [...createLines(read, out, context), ...objectBody(node, read, out, coerce, context)]
}

// One pass over the input's own keys, so the result has them in the input's order: a declared key is checked
// and written by its child, any other key goes to the default case. A required key that never came falls back.
function objectBody(node: PrepareNode, read: string, out: string, coerce: boolean, context: EmitContext): string[] {
  const key = context.nextName('key')
  const children = [...(node.children ?? [])]
  const cases = children.flatMap(([name, child]) => caseLines(name, child, read, out, coerce, context))
  return [
    `for (const ${key} of Object.keys(${read})) {`,
    `  switch (${key}) {`,
    ...indented(indented(cases)),
    `    default: ${undeclaredKey(node.open === true, key, read, out)}`,
    '  }',
    '}',
    ...missingKeyLines(children, read)
  ]
}

function caseLines(name: string, child: PrepareNode, read: string, out: string, coerce: boolean, context: EmitContext): string[] {
  const property = JSON.stringify(name)
  const value = context.nextName('value')
  const code = emitChild(child, value, `${out}[${property}]`, coerce, context)
  const body = child.optional ? `if (${value} === undefined) { ${out}[${property}] = undefined; } else { ${code} }` : code
  return [`case ${property}: {`, `  const ${value} = ${read}[${property}];`, `  ${body}`, '  break;', '}']
}

// A closed object with an undeclared key falls back. An open object keeps it, except a key that would be read
// as the prototype rather than as data: that input is left to the generic path.
function undeclaredKey(open: boolean, key: string, read: string, out: string): string {
  if (!open) return 'return undefined;'
  return `if (${JSON.stringify(PROTOTYPE_KEYS)}.includes(${key})) return undefined; ${out}[${key}] = ${read}[${key}];`
}

function missingKeyLines(children: readonly (readonly [string, PrepareNode])[], read: string): string[] {
  const missing = children.filter(([, child]) => !child.optional).map(([name]) => `${read}[${JSON.stringify(name)}] === undefined`)
  return missing.length === 0 ? [] : [`if (${missing.join(' || ')}) return undefined;`]
}

function emitChild(child: PrepareNode, read: string, write: string, coerce: boolean, context: EmitContext): string {
  if (child.kind === 'leaf' && child.strategy) return child.strategy.emit(read, write, coerce)
  if (child.kind === 'union') return emitUnion(child, read, write, context)
  if (child.kind === 'array') return emitArray(child, read, write, coerce, context)
  if (child.kind === 'object') return emitNestedObject(child, read, write, context)
  throw new Error(EmitMessage.unsupportedNode(child.kind))
}

// The tag picks one branch; each branch is an object with the same unknown-key and type rules. No branch matches: fall back.
function emitUnion(node: PrepareNode, read: string, write: string, context: EmitContext): string {
  const nested = context.nextName('nested')
  const tag = `${read}[${JSON.stringify(node.discriminator)}]`
  const branches = [...(node.branches ?? [])].map(([value, branch], index) => {
    const keyword = index === 0 ? 'if' : 'else if'
    return [
      `${keyword} (${tag} === ${JSON.stringify(value)}) {`,
      ...indented(objectBody(branch, read, nested, NESTED_COERCE, context)),
      '}'
    ].join('\n')
  })
  return [...createLines(read, nested, context), ...branches, 'else return undefined;', `${write} = ${nested};`].join('\n')
}

function emitNestedObject(node: PrepareNode, read: string, write: string, context: EmitContext): string {
  const nested = context.nextName('nested')
  return [...objectLines(node, read, nested, NESTED_COERCE, context), `${write} = ${nested};`].join('\n')
}

function emitArrayItem(item: PrepareNode, element: string, write: string, coerce: boolean, context: EmitContext): string {
  if (item.kind === 'leaf' && item.strategy) return item.strategy.emit(element, write, coerce)
  if (item.kind === 'object') return emitNestedObject(item, element, write, context)
  if (item.kind === 'array') return emitArray(item, element, write, coerce, context)
  throw new Error(EmitMessage.unsupportedArrayItem(item.kind))
}

// Every element goes through the item's strategy; any element that does not fit makes the whole value fall back.
function emitArray(node: PrepareNode, read: string, write: string, coerce: boolean, context: EmitContext): string {
  const item = node.item
  if (!item) throw new Error(EmitMessage.arrayItemMissing)
  const arr = context.nextName('arr')
  const index = context.nextName('i')
  const element = context.nextName('el')
  return [
    `if (!Array.isArray(${read})) return undefined;`,
    `const ${arr} = new Array(${read}.length);`,
    `for (let ${index} = 0; ${index} < ${read}.length; ${index}++) {`,
    `  const ${element} = ${read}[${index}];`,
    `  ${emitArrayItem(item, element, `${arr}[${index}]`, coerce, context)}`,
    '}',
    `${write} = ${arr};`
  ].join('\n')
}
