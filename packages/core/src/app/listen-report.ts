import { createContainerProbe, isLoopbackHost, type ContainerProbe } from '../support/runtime/container.ts'
import { LogEvent } from '../support/logging/log-event.ts'
import { renderBanner, BannerMode, type BannerModeName } from '../support/logging/banner.ts'
import { defaultColor, defaultFormat, JSON_FORMAT } from '../support/logging/log-format.ts'
import type { Logger } from '../support/logging/logger.ts'
import type { Runtime } from '../support/runtime/runtime.ts'
import { LINE_FEED } from '../support/text/text.ts'

const ANY_ADDRESS_HOSTS: readonly string[] = ['0.0.0.0', '::']
export const DISPLAY_HOST = 'localhost'

export interface ListenReportInput {
  address: string
  port: number
  dev: boolean
  banner: boolean
  runtime: Runtime
  log: Logger
  output: (text: string) => void
  containerProbe?: ContainerProbe
}

/** Tells the operator where the app is reachable, and warns when a loopback bind cannot be reached from outside a container. */
export function reportListening(input: ListenReportInput): void {
  warnIfLoopbackInContainer(input)
  if (input.banner) printBanner(input)
}

function warnIfLoopbackInContainer({ address, containerProbe, runtime, log }: ListenReportInput): void {
  const probe = containerProbe ?? createContainerProbe(runtime.env, runtime.exists)
  if (isLoopbackHost(address) && probe.isContainer()) log.warn(LogEvent.LoopbackInContainer, { host: address })
}

// With JSON logs stdout must stay pure JSON lines, so the human banner is not written.
function printBanner({ address, port, dev, runtime, output }: ListenReportInput): void {
  if (defaultFormat(runtime) === JSON_FORMAT) return
  const displayHost = ANY_ADDRESS_HOSTS.includes(address) ? DISPLAY_HOST : address
  const mode: BannerModeName = dev ? BannerMode.Development : BannerMode.Production
  output(renderBanner({ mode, host: displayHost, port }, defaultColor(runtime)) + LINE_FEED)
}
