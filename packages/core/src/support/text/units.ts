/** Byte counts by unit: `Bytes.MiB`. */
export const Bytes = {
  KiB: 1024,
  MiB: 1024 * 1024
} as const

export const Duration = {
  Second: 1000
} as const

export const seconds = (count: number): number => count * Duration.Second

export const Radix = {
  Hex: 16
} as const
