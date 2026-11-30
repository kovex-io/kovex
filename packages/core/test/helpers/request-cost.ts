import { createHook } from 'node:async_hooks'

const PROMISE_RESOURCE = 'PROMISE'
const STACK_DEPTH = 30

export async function errorsBuiltWhile(use: () => Promise<void>): Promise<number> {
  const NativeError = globalThis.Error
  let built = 0
  globalThis.Error = new Proxy(NativeError, { construct: (target, args, newTarget) => { built += 1; return Reflect.construct(target, args, newTarget) } })
  try {
    await use()
  } finally {
    globalThis.Error = NativeError
  }
  return built
}

// A promise counts when a frame of its creation stack lies in the code under test, so promises made by node or by the test client are left out.
export async function promisesCreatedWhile(use: () => Promise<void>, sourceMarker: string): Promise<number> {
  const nativeLimit = Error.stackTraceLimit
  let created = 0
  const hook = createHook({
    init(_id, type) {
      if (type !== PROMISE_RESOURCE) return
      const holder: { stack?: string } = {}
      Error.captureStackTrace(holder)
      if (holder.stack?.includes(sourceMarker)) created += 1
    }
  })
  Error.stackTraceLimit = STACK_DEPTH
  hook.enable()
  try {
    await use()
  } finally {
    hook.disable()
    Error.stackTraceLimit = nativeLimit
  }
  return created
}
