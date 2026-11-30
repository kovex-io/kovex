// Node 22 has no native Symbol.metadata. Standard decorators only populate
// `context.metadata` when it exists, so this must be imported before any decorated module.
// Writing to a global is the documented polyfill; the cast is needed because the lib types declare `metadata` read-only.
;(Symbol as { metadata: symbol }).metadata ??= Symbol.for('Symbol.metadata')

export {}
