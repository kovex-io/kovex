// The developer-loop budgets of docs/benchmarks.md. dev.e2e.test.ts enforces the interrupt and type-error budgets, the crash recovery budget is neither measured nor asserted by a script, and benchmarks-doc.test.ts checks the document quotes all three.
export const CRASH_RECOVERY_MS = 1000
export const INTERRUPT_BUDGET_MS = 2000
export const TYPE_ERROR_BUDGET_MS = 2000
