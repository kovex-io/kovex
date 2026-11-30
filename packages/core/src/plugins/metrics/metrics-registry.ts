import { LINE_FEED } from '../../support/text/text.ts'

/** A metric family that can write itself as Prometheus text lines. */
export interface MetricFamily {
  render(): string[]
}

const LABEL_SEPARATOR = ','
const BACKSLASH = /\\/g
const QUOTE = /"/g
const NEWLINE = /\n/g
const ESCAPED_BACKSLASH = '\\\\'
const ESCAPED_QUOTE = '\\"'
const ESCAPED_NEWLINE = '\\n'
const HELP_PREFIX = '# HELP'
const TYPE_PREFIX = '# TYPE'
const BUCKET_SUFFIX = '_bucket'
const SUM_SUFFIX = '_sum'
const COUNT_SUFFIX = '_count'
const LE_LABEL = 'le'
const POSITIVE_INFINITY_LABEL = '+Inf'

const MetricType = { Counter: 'counter', Gauge: 'gauge', Histogram: 'histogram' } as const

const escapeLabelValue = (value: string): string =>
  value.replace(BACKSLASH, ESCAPED_BACKSLASH).replace(QUOTE, ESCAPED_QUOTE).replace(NEWLINE, ESCAPED_NEWLINE)

/** `name="value"` pairs joined, ready to sit between braces. Also the key a series is stored under. */
export function labelSet(pairs: ReadonlyArray<readonly [name: string, value: string]>): string {
  return pairs.map(([name, value]) => `${name}="${escapeLabelValue(value)}"`).join(LABEL_SEPARATOR)
}

const formatNumber = (value: number): string => (value === Infinity ? POSITIVE_INFINITY_LABEL : String(value))
const braced = (labels: string): string => (labels === '' ? '' : `{${labels}}`)
const header = (name: string, help: string, type: string): string[] => [`${HELP_PREFIX} ${name} ${help}`, `${TYPE_PREFIX} ${name} ${type}`]

export function renderMetrics(families: readonly MetricFamily[]): string {
  return families.flatMap((family) => family.render()).join(LINE_FEED) + LINE_FEED
}

export class Counter implements MetricFamily {
  readonly #series = new Map<string, number>()
  readonly name: string
  readonly help: string
  constructor(name: string, help: string) {
    this.name = name
    this.help = help
  }

  inc(labels: string): void {
    this.#series.set(labels, (this.#series.get(labels) ?? 0) + 1)
  }

  render(): string[] {
    const lines = [...this.#series].map(([labels, value]) => `${this.name}${braced(labels)} ${value}`)
    return [...header(this.name, this.help, MetricType.Counter), ...lines]
  }
}

export class Gauge implements MetricFamily {
  #value = 0
  readonly name: string
  readonly help: string
  constructor(name: string, help: string) {
    this.name = name
    this.help = help
  }

  add(delta: number): void {
    this.#value += delta
  }

  set(value: number): void {
    this.#value = value
  }

  render(): string[] {
    return [...header(this.name, this.help, MetricType.Gauge), `${this.name} ${formatNumber(this.#value)}`]
  }
}

interface HistogramSeries {
  readonly counts: number[]
  sum: number
  count: number
}

export class Histogram implements MetricFamily {
  readonly #series = new Map<string, HistogramSeries>()
  readonly #bounds: readonly number[]
  readonly name: string
  readonly help: string
  constructor(name: string, help: string, buckets: readonly number[]) {
    this.name = name
    this.help = help
    this.#bounds = [...buckets].sort((a, b) => a - b)
  }

  observe(labels: string, value: number): void {
    let series = this.#series.get(labels)
    if (series === undefined) {
      series = { counts: this.#bounds.map(() => 0), sum: 0, count: 0 }
      this.#series.set(labels, series)
    }
    const bucket = this.#bounds.findIndex((bound) => value <= bound)
    if (bucket >= 0) series.counts[bucket] = (series.counts[bucket] ?? 0) + 1
    series.sum += value
    series.count += 1
  }

  render(): string[] {
    const lines = [...this.#series].flatMap(([labels, series]) => this.#renderSeries(labels, series))
    return [...header(this.name, this.help, MetricType.Histogram), ...lines]
  }

  #renderSeries(labels: string, series: HistogramSeries): string[] {
    const prefix = labels === '' ? '' : `${labels}${LABEL_SEPARATOR}`
    let cumulative = 0
    const buckets = [...this.#bounds, Infinity].map((bound, index) => {
      cumulative += series.counts[index] ?? 0
      const total = bound === Infinity ? series.count : cumulative
      return `${this.name}${BUCKET_SUFFIX}{${prefix}${LE_LABEL}="${formatNumber(bound)}"} ${total}`
    })
    return [...buckets, `${this.name}${SUM_SUFFIX}${braced(labels)} ${series.sum}`, `${this.name}${COUNT_SUFFIX}${braced(labels)} ${series.count}`]
  }
}
