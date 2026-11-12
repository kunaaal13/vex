/** Colour conversions for the colour picker: `#rrggbb` to and from hue, saturation and brightness. Pure. */

/** Hue 0–360, saturation and brightness 0–1. */
export interface Hsv {
  h: number
  s: number
  v: number
}

/** A `#rrggbb` colour as HSV; black for anything else. */
export function hexToHsv(hex: string): Hsv {
  const match = /^#([0-9a-f]{6})$/i.exec(hex.trim())
  const value = match?.[1] ?? "000000"
  const r = Number.parseInt(value.slice(0, 2), 16) / 255
  const g = Number.parseInt(value.slice(2, 4), 16) / 255
  const b = Number.parseInt(value.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const delta = max - Math.min(r, g, b)

  return { h: hueOf(r, g, b, max, delta), s: max === 0 ? 0 : delta / max, v: max }
}

function hueOf(r: number, g: number, b: number, max: number, delta: number): number {
  if (delta === 0) return 0

  return (sectorOf(r, g, b, max, delta) * 60 + 360) % 360
}

/** Which sixth of the hue circle, by the strongest channel. */
function sectorOf(r: number, g: number, b: number, max: number, delta: number): number {
  if (max === r) return ((g - b) / delta) % 6

  if (max === g) return (b - r) / delta + 2

  return (r - g) / delta + 4
}

/** HSV as `#rrggbb`. */
export function hsvToHex({ h, s, v }: Hsv): string {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6
    const value = v - v * s * Math.max(0, Math.min(k, 4 - k, 1))

    return Math.round(value * 255)
      .toString(16)
      .padStart(2, "0")
  }

  return `#${channel(5)}${channel(3)}${channel(1)}`
}

/** Keeps a number within `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}
