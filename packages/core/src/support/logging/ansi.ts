export const ESCAPE = '\u001b['
export const RESET = `${ESCAPE}0m`

export const Tone = {
  Gray: 90,
  Red: 31,
  Green: 32,
  Yellow: 33,
  Cyan: 36,
  Bold: 1
} as const

export function paint(text: string, tone: number, color: boolean): string {
  return color ? `${ESCAPE}${tone}m${text}${RESET}` : text
}
