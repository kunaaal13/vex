import { nativeImage, type NativeImage } from "electron"
import type { Dot } from "thinking-orbs/engine"

const SIZE = 128
const TILE_START = 12.5
const TILE_END = 115.5
const CORNER = 23.125

function background(dark: boolean): Buffer {
  const pixels = Buffer.alloc(SIZE * SIZE * 4)
  const color = dark ? 10 : 250

  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const dx = Math.max(TILE_START + CORNER - (x + 0.5), 0, x + 0.5 - (TILE_END - CORNER))
      const dy = Math.max(TILE_START + CORNER - (y + 0.5), 0, y + 0.5 - (TILE_END - CORNER))
      const alpha = Math.max(0, Math.min(1, CORNER + 0.5 - Math.hypot(dx, dy)))
      const index = (y * SIZE + x) * 4

      const value = Math.round(color * alpha)

      pixels[index] = value
      pixels[index + 1] = value
      pixels[index + 2] = value
      pixels[index + 3] = Math.round(alpha * 255)
    }
  }

  return pixels
}

const LIGHT_BACKGROUND = background(false)
const DARK_BACKGROUND = background(true)

/** Draws a native taskbar icon from the same orb frame used in the app. */
export function orbIcon(dots: Dot[], dark: boolean): NativeImage {
  const pixels = Buffer.from(dark ? DARK_BACKGROUND : LIGHT_BACKGROUND)
  const ink = dark ? 250 : 10

  for (const dot of dots) {
    const cx = 28 + dot.x * 1.125
    const cy = 28 + dot.y * 1.125
    const radius = dot.r * 1.125
    const opacity = Math.max(0, Math.min(1, (dot.a ?? 1) * (1 - dot.white) * 2))
    const left = Math.max(0, Math.floor(cx - radius - 0.5))
    const right = Math.min(SIZE - 1, Math.ceil(cx + radius + 0.5))
    const top = Math.max(0, Math.floor(cy - radius - 0.5))
    const bottom = Math.min(SIZE - 1, Math.ceil(cy + radius + 0.5))

    for (let y = top; y <= bottom; y++) {
      for (let x = left; x <= right; x++) {
        const coverage = Math.max(
          0,
          Math.min(1, radius + 0.5 - Math.hypot(x + 0.5 - cx, y + 0.5 - cy)),
        )
        const alpha = coverage * opacity
        const index = (y * SIZE + x) * 4
        const existing = pixels[index] ?? 0
        const color = Math.round(existing + (ink - existing) * alpha)

        pixels[index] = color
        pixels[index + 1] = color
        pixels[index + 2] = color
      }
    }
  }

  return nativeImage.createFromBitmap(pixels, { width: SIZE, height: SIZE })
}
