export { ExitCode, exitCodeFor } from '../exit-code.ts'

export const ChangeAction = {
  Hot: 'hot',
  Restart: 'restart',
  Ignore: 'ignore'
} as const
export type ChangeAction = (typeof ChangeAction)[keyof typeof ChangeAction]

// ESM cannot unload modules, so each reload keeps about 1.7 MB (measured on a 150-module graph after a forced GC).
// 29 reloads keep the growth under 50 MB.
export const MAX_HOT_RELOADS = 29
// Tests lower the cap through this variable to reach the restart without hundreds of edits.
export const MAX_HOT_RELOADS_ENV = 'KOVEX_MAX_HOT_RELOADS'
export const PORT_IN_USE_CODE = 'EADDRINUSE'
export const DEV_HOST = '127.0.0.1'
// Both loopback families: a server on one of them makes the port unusable for the dev server.
export const PROBE_HOSTS: readonly string[] = [DEV_HOST, '::1']
// A probe that does not answer within this time counts the port as taken: a stalled network stack must not hang the command.
export const PROBE_TIMEOUT_MS = 1000
export const UNSUPPORTED_FAMILY_CODE = 'EADDRNOTAVAIL'
export const DEV_PORT_SCAN_LIMIT = 20
// Tells the dev child to colour its output; its stdout is a pipe, so it cannot see the terminal itself.
export const FORCE_COLOR_ENV = 'FORCE_COLOR'
export const NODE_ENV_VARIABLE = 'NODE_ENV'
// The docs toggle the dev command passes to its child; core reads the same names (its DocsEnv).
export const DocsToggle = { Variable: 'KOVEX_DOCS', On: 'on', Off: 'off' } as const
export const DEVELOPMENT_MODE = 'development'
export const DEBOUNCE_MS = 30

export const MIN_BACKOFF_MS = 100
export const MAX_BACKOFF_MS = 2000
export const BACKOFF_FACTOR = 2
export const BACKOFF_RESET_UPTIME_MS = 5000

export const STOP_TIMEOUT_MS = 2000
export const STOP_SIGNAL = 'SIGINT'
// Longer than the child's own wait for its type checker, so a child that is shutting down in order is not cut short.
export const FORWARD_KILL_TIMEOUT_MS = 5000
// The one signal a process cannot ignore; sent when the polite one was not obeyed in time.
export const KILL_SIGNAL = 'SIGKILL'
export const SHUTDOWN_SIGNALS = ['SIGTERM', 'SIGINT', 'SIGHUP'] as const
export const FORWARDED_SIGNALS = SHUTDOWN_SIGNALS

// process.argv starts with the Node binary and the script path; the user's arguments follow.
export const USER_ARGV_START = 2

export const LINE_FEED = '\n'
export const CARRIAGE_RETURN = '\r'

export const TYPECHECK_PREFIX = '[types]'
export const TYPECHECK_ARGS = ['--noEmit', '--watch', '--preserveWatchOutput'] as const
// Given on every run: TypeScript 7 colours piped output whenever FORCE_COLOR is set, even to 0.
export const TYPECHECK_PRETTY_FLAG = '--pretty'
export const TYPECHECK_STOP_SIGNAL = 'SIGTERM'
export const TYPECHECK_STOP_TIMEOUT_MS = 1000
export const NODE_MODULES_DIR = 'node_modules'
export const TSC_RELATIVE_PATH = [NODE_MODULES_DIR, '.bin', 'tsc'] as const

export const GENERATION_QUERY_KEY = 'kovex'

export const IGNORED_DIRS: readonly string[] = [NODE_MODULES_DIR, '.git', '.kovex', 'dist']
