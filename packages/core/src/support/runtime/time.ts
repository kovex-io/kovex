const MILLIS_PRECISION_DIGITS = 2

export const elapsedMillis = (monotonic: () => number, startedAt: number): number =>
  Number((monotonic() - startedAt).toFixed(MILLIS_PRECISION_DIGITS))
