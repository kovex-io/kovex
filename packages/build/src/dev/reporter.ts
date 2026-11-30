import { LINE_FEED } from './constants.ts'
import type { EmittingLevel } from '@kovex/core'
import { BannerMode, formatClock, formatTag, renderBanner } from '@kovex/core/internal'

export interface Reporter {
  ready(host: string, port: number, ms: number): void
  reloaded(routes: number, ms: number): void
  failed(error: Error): void
  restarting(reason: string): void
}

export interface ReporterOptions {
  write: (s: string) => void
  now: () => number
  color?: boolean
}

export function createReporter(options: ReporterOptions): Reporter {
  const { write, now, color = false } = options

  const line = (level: EmittingLevel, text: string) => {
    write(`${formatClock(now())} ${formatTag(level, color)} ${text}${LINE_FEED}`)
  }

  return {
    ready(host: string, port: number, ms: number) {
      write(renderBanner({ mode: BannerMode.Development, host, port, readyMs: ms }, color) + LINE_FEED)
    },

    reloaded(routes: number, ms: number) {
      line('info', `reloaded ${routes} routes in ${ms}ms`)
    },

    failed(error: Error) {
      const lineNumber = error.stack?.match(/:(\d+):\d+/)?.[1]
      const at = lineNumber === undefined ? '' : `:${lineNumber}`
      line('error', `${at}: ${error.message}`.trimStart())
    },

    restarting(reason: string) {
      line('info', `restarting: ${reason}`)
    }
  }
}
