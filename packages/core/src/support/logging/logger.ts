import { LogField } from './log-event.ts'
import { systemRuntime, type Runtime } from '../runtime/runtime.ts'
import { defaultColor, defaultFormat, formatPretty, jsonLine, JSON_FORMAT, PRETTY_FORMAT } from './log-format.ts'
import { LINE_FEED } from '../text/text.ts'

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'silent'] as const
/** The least severe level a logger writes, from `debug` to `error`; `silent` writes nothing. */
export type Level = (typeof LOG_LEVELS)[number]
/** A level a line is written at. */
export type EmittingLevel = Exclude<Level, 'silent'>
/** Structured data written beside a log message. */
export type Fields = Record<string, unknown>

/** Writes one line per call at or above its level; `child` returns a logger that adds `bindings` to every line. */
export interface Logger {
  debug(msg: string, fields?: Fields): void
  info(msg: string, fields?: Fields): void
  warn(msg: string, fields?: Fields): void
  error(msg: string, fields?: Fields): void
  child(bindings: Fields): Logger
}

/** Readable lines, or one JSON object per line. */
export type LogFormat = typeof PRETTY_FORMAT | typeof JSON_FORMAT

export interface LoggerOptions {
  /** The least severe level written. Default `info`. */
  level?: Level
  /** Where each line goes. Default: standard output. */
  write?: (line: string) => void
  /** Fields added to every line. */
  bindings?: Fields
  /** Default: `json` when KOVEX_LOG_FORMAT=json, otherwise `pretty`. */
  format?: LogFormat
  /** Colour the readable format. Default: on for a terminal or with FORCE_COLOR, off with NO_COLOR. */
  color?: boolean
  /** Where the time, the environment and standard output come from. Default: the system. */
  runtime?: Runtime
}

const DEFAULT_LEVEL: Level = 'info'
const rankOf = (level: Level): number => LOG_LEVELS.indexOf(level)
const RESERVED = new Set<string>(Object.values(LogField))

function buildRecord(level: EmittingLevel, time: number, msg: string, bindings: Fields, fields: Fields | undefined): Fields {
  const record: Fields = { [LogField.Level]: level, [LogField.Time]: time, [LogField.Message]: msg }
  for (const src of [bindings, fields]) {
    if (src) for (const k of Object.keys(src)) if (!RESERVED.has(k)) record[k] = src[k]
  }
  return record
}

function renderer(format: LogFormat, color: boolean): (record: Fields) => string {
  if (format === JSON_FORMAT) return (record) => jsonLine(record)
  return (record) => formatPretty(record, color)
}

// What a logger writes with. Resolved once, when the root logger is made, so children never read the environment.
interface ResolvedLogger {
  readonly threshold: number
  readonly now: () => number
  readonly write: (line: string) => void
  readonly render: (record: Fields) => string
}

function resolveLogger(opts: LoggerOptions): ResolvedLogger {
  const runtime = opts.runtime ?? systemRuntime
  return {
    threshold: rankOf(opts.level ?? DEFAULT_LEVEL),
    now: runtime.now,
    write: opts.write ?? ((line: string) => { runtime.stdout.write(line + LINE_FEED) }),
    render: renderer(opts.format ?? defaultFormat(runtime), opts.color ?? defaultColor(runtime))
  }
}

function loggerWith(resolved: ResolvedLogger, bindings: Fields): Logger {
  const emit = (level: EmittingLevel, msg: string, fields?: Fields): void => {
    if (rankOf(level) < resolved.threshold) return
    try {
      resolved.write(resolved.render(buildRecord(level, resolved.now(), msg, bindings, fields)))
    } catch {
      // swallow: a broken sink must not take the request down
    }
  }

  const logger: Logger = {
    debug: (m, f) => emit('debug', m, f),
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
    child: (extra) => loggerWith(resolved, { ...bindings, ...extra })
  }
  return logger
}

/** Logs as readable lines by default, or as JSON lines with KOVEX_LOG_FORMAT=json. Logging never throws into the caller. */
export function createLogger(opts: LoggerOptions = {}): Logger {
  return loggerWith(resolveLogger(opts), opts.bindings ?? {})
}
