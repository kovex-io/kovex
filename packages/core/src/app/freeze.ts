import { defaultReplyConverters, type ReplyConverter } from '../context/reply.ts'
import type { RawHandler } from '../http/transport.ts'
import type { RouteTable } from '../routing/route-table.ts'
import { responseConflicts, type ErrorContract } from '../routing/error-contract.ts'
import type { Logger } from '../support/logging/logger.ts'
import type { Runtime } from '../support/runtime/runtime.ts'
import type { ResolvedErrorBody } from '../support/errors/error-body.ts'
import { assertErrorEntries, ERRORS_KEY, type ErrorEntry } from '../support/errors/error-entry.ts'
import { LINE_FEED } from '../support/text/text.ts'
import { missingCapabilities, type Capability } from './capabilities.ts'
import { compareArtifacts, type ArtifactStore } from './artifacts.ts'
import type { InterceptorEntry } from './request/pipeline.ts'
import { RequestHandler, type RequestHandlerDeps, type RouteEntry } from './request/request-handler.ts'
import { resolveLogRequests, LogRequestsEnv } from './request/request-logging.ts'
import { LoggerAccessLog, NoAccessLog, type AccessLog } from './request/access-log.ts'
import { createErrorReplyCheck } from './contract/error-reply-check.ts'
import { createResponseGuard, ResponseMode } from './contract/contract-guard.ts'

const APP_ERRORS_OPTION = 'new Kovex({ errors })'

/** The part of the app's options that freezing reads. */
export interface FreezeOptions {
  errors?: readonly ErrorEntry[]
  responses?: ResponseMode
  replyConverters?: ReplyConverter[]
  logRequests?: boolean
}

export interface FreezeInput {
  routes: RouteTable<RouteEntry>
  interceptors: readonly InterceptorEntry[]
  options: FreezeOptions
  provided: ReadonlySet<Capability>
  artifacts: ArtifactStore
  log: Logger
  dev: boolean
  runtime: Runtime
  errorBody: ResolvedErrorBody
  contract: (appEntries: readonly ErrorEntry[]) => ErrorContract
}

/** Refuses an error configuration the app cannot honour: malformed entries first, then two bodies for one status. */
export function verifiedErrorEntries(input: FreezeInput): readonly ErrorEntry[] {
  const appEntries = checkedErrorEntries(input)
  assertOneBodyPerStatus(input, appEntries)
  return appEntries
}

/** Runs every start-up check in order and returns the app's error entries. Nothing is built, so the caller may freeze before building. */
export function verifyFreeze(input: FreezeInput): readonly ErrorEntry[] {
  const appEntries = verifiedErrorEntries(input)
  assertCapabilitiesAndArtifacts(input)
  return appEntries
}

export function buildHandler(input: FreezeInput, appEntries: readonly ErrorEntry[]): RawHandler {
  return new RequestHandler(handlerDeps(input, appEntries)).handle
}

function checkedErrorEntries({ options, routes }: FreezeInput): readonly ErrorEntry[] {
  const appEntries: unknown = options.errors ?? []
  assertErrorEntries(appEntries, APP_ERRORS_OPTION)
  for (const { method, pattern, meta } of routes.list()) {
    if (meta[ERRORS_KEY] !== undefined) assertErrorEntries(meta[ERRORS_KEY], `${method} ${pattern}`)
  }
  return appEntries
}

function assertOneBodyPerStatus({ routes, contract }: FreezeInput, appEntries: readonly ErrorEntry[]): void {
  const appContract = contract(appEntries)
  const conflicts = responseConflicts(routes.list(), appContract, appContract.body.schema)
  if (conflicts.length > 0) throw new Error(conflicts.join(LINE_FEED))
}

function assertCapabilitiesAndArtifacts({ routes, provided, artifacts }: FreezeInput): void {
  const problems = missingCapabilities(routes.list(), provided)
  if (problems.length > 0) throw new Error(problems.join(LINE_FEED))
  const { mismatches, unchanged } = compareArtifacts(routes.list(), artifacts)
  if (artifacts.strict && mismatches.length > 0) throw new Error(mismatches.join(LINE_FEED))
  artifacts.keepFastPaths(unchanged)
}

function handlerDeps(input: FreezeInput, appEntries: readonly ErrorEntry[]): RequestHandlerDeps {
  const { routes, interceptors, options, log, dev, errorBody, contract } = input
  const mode = options.responses ?? ResponseMode.Enforce
  const errorCheck = createErrorReplyCheck(mode, contract(appEntries))
  return {
    routes,
    interceptors,
    log,
    dev,
    errorBody,
    appEntries,
    converters: [...(options.replyConverters ?? []), ...defaultReplyConverters],
    accessLog: accessLog(input),
    responseGuard: createResponseGuard(mode, log, errorCheck),
    errorCheck,
  }
}

function accessLog({ runtime, options, dev }: FreezeInput): AccessLog {
  const enabled = resolveLogRequests({
    env: runtime.env[LogRequestsEnv.Variable],
    option: options.logRequests,
    dev,
  })
  return enabled ? new LoggerAccessLog(runtime.monotonic) : NoAccessLog
}
