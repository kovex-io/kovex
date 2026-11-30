// Where and under what load a benchmark ran, so a report can be judged later. The collaborators are injected, so it is unit tested.
const REV_PARSE_ARGS = ['rev-parse', 'HEAD'] as const
const STATUS_ARGS = ['status', '--porcelain'] as const

export interface ProvenanceDeps {
  readonly git: (args: readonly string[]) => string
  readonly cpus: () => number
  readonly loadavg: () => number[]
}

export interface Provenance {
  readonly commit: string
  readonly dirty: boolean
  readonly cpus: number
  readonly load: number[]
}

export function provenance(deps: ProvenanceDeps): Provenance {
  return {
    commit: deps.git(REV_PARSE_ARGS).trim(),
    dirty: deps.git(STATUS_ARGS).trim().length > 0,
    cpus: deps.cpus(),
    load: deps.loadavg()
  }
}
