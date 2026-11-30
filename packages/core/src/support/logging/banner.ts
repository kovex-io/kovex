import { isIPv6 } from 'node:net'
import { paint, Tone } from './ansi.ts'
import { KOVEX_VERSION } from '../runtime/version.ts'

export const BannerMode = {
  Development: 'development',
  Production: 'production'
} as const
export type BannerModeName = (typeof BannerMode)[keyof typeof BannerMode]

export interface BannerInfo {
  mode: BannerModeName
  host: string
  port: number
  version?: string
  readyMs?: number
}

const NAME = 'KOVEX'
const LABEL_WIDTH = 8
const ARROW = '➜'
const INDENT = '  '
const MS_SUFFIX = 'ms'
const READY = 'ready'

export const urlHost = (host: string): string => (isIPv6(host) ? `[${host}]` : host)

function line(label: string, value: string, color: boolean): string {
  return `${INDENT}${paint(ARROW, Tone.Green, color)}  ${paint(label.padEnd(LABEL_WIDTH), Tone.Bold, color)}${value}`
}

export function renderBanner(info: BannerInfo, color: boolean): string {
  const url = `http://${urlHost(info.host)}:${info.port}/`
  const version = info.version ?? KOVEX_VERSION
  const head = `${INDENT}${paint(NAME, Tone.Bold, color)} v${version}  ${info.mode}`
  const ready = info.readyMs === undefined ? '' : `  ${READY} in ${info.readyMs} ${MS_SUFFIX}`
  return ['', head + ready, '', line('Local:', paint(url, Tone.Cyan, color), color), ''].join('\n')
}
