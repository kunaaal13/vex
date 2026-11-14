/// <reference lib="webworker" />

// The background effects worker: decodes one background image, runs it through an effect and posts
// back a PNG. A 2048px image is a few million pixels of per-pixel work, so it happens here rather
// than on the page's thread. Sources and rendered blobs are cached per image revision, so going back
// to an effect the user just looked at costs nothing.

import {
  type BackgroundEffect,
  effectThemeKey,
  pruneByRevision,
  type WorkerRequest,
} from "./background-effects-types"

/** RGBA pixels. Spelled with the buffer type because `ImageData` refuses a shared one. */
type Pixels = Uint8ClampedArray<ArrayBuffer>

/** A decoded image: its RGBA pixels, and the Rec. 709 luma of each one. */
interface Source {
  width: number
  height: number
  pixels: Pixels
  luma: Uint8Array
}

/** One effect: the source's pixels in, the same size's pixels out. */
type Effect = (source: Source, light: boolean) => Pixels

/** Longest side a source is kept at. Past this the effects stop reading as texture and only cost time. */
const MAX_SOURCE_SIDE = 2048

const sources = new Map<string, Source>()
const rendered = new Map<string, Blob>()

/** Answers a request: `result` for a render, neither field for a load. */
function reply(id: number, result?: Blob): void {
  postMessage(result === undefined ? { id } : { id, result })
}

/** Answers a request the worker could not finish; the page turns this into a rejection. */
function replyError(id: number, error: string): void {
  postMessage({ id, error })
}

/** The index of the source pixel under `(x, y)`, clamped to the image edges. */
function coverIndex(source: Source, x: number, y: number): number {
  const sourceX = Math.max(0, Math.min(source.width - 1, Math.floor(x)))
  const sourceY = Math.max(0, Math.min(source.height - 1, Math.floor(y)))

  return sourceY * source.width + sourceX
}

function sampleCover(source: Source, x: number, y: number): number {
  return source.luma[coverIndex(source, x, y)] ?? 0
}

/** 4x4 Bayer matrix: each cell's threshold, in sixteenths of a step. */
const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const

function bayerThreshold(x: number, y: number): number {
  return BAYER[Math.floor(y / 2) % 4]?.[Math.floor(x / 2) % 4] ?? 0
}

/**
 * One dithered colour: a pixel above its cell's threshold is pushed to full strength on its
 * strongest channel, one below is crushed to near black. Two tones per block, so the artwork keeps
 * its colours while the 2x2 grid stays visible.
 */
function ditherColor(
  r: number,
  g: number,
  b: number,
  a: number,
  threshold: number,
): readonly [number, number, number, number] {
  const peak = Math.max(r, g, b)
  const bright = peak / 255 > (threshold + 0.5) / 16
  const gain = bright ? 255 / Math.max(peak, 1) : 0.08

  return [Math.round(r * gain), Math.round(g * gain), Math.round(b * gain), a]
}

function nonePixels(source: Source): Pixels {
  return new Uint8ClampedArray(source.pixels)
}

/** Each 2x2 block takes the colour of its bottom-right pixel, thresholded by its place in the grid. */
function ditherPixels(source: Source): Pixels {
  const output = new Uint8ClampedArray(source.pixels.length)

  for (let y = 0; y < source.height; y += 2) {
    for (let x = 0; x < source.width; x += 2) {
      const sx = Math.min(x + 1, source.width - 1)
      const sy = Math.min(y + 1, source.height - 1)
      const base = coverIndex(source, sx, sy) * 4
      const color = ditherColor(
        source.pixels[base] ?? 0,
        source.pixels[base + 1] ?? 0,
        source.pixels[base + 2] ?? 0,
        source.pixels[base + 3] ?? 0,
        bayerThreshold(x, y),
      )

      for (let dy = 0; dy < Math.min(2, source.height - y); dy += 1) {
        for (let dx = 0; dx < Math.min(2, source.width - x); dx += 1) {
          output.set(color, ((y + dy) * source.width + x + dx) * 4)
        }
      }
    }
  }

  return output
}

/**
 * Ten glyphs of rising density, 7 columns by 8 rows, each row a bitmask read from bit 4 down. The
 * ramp is picked by the square root of the ink density, which spreads the sparse end over more of
 * the image than a linear pick would.
 */
const GLYPHS: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 4, 0],
  [0, 4, 0, 0, 4, 0, 0],
  [0, 0, 0, 14, 0, 0, 0],
  [0, 0, 14, 0, 14, 0, 0],
  [0, 4, 4, 31, 4, 4, 0],
  [0, 21, 14, 31, 14, 21, 0],
  [10, 10, 31, 10, 31, 10, 10],
  [17, 2, 4, 4, 8, 16, 17],
  [14, 17, 23, 21, 23, 16, 14],
]

/**
 * A 6x8 cell grid of glyphs. A glyph's ink takes the colour of its cell's centre pixel and its gaps
 * take the paper colour, so a light theme prints dark ink on white and a dark theme the reverse.
 * The 60/40 blend keeps the artwork readable under the characters.
 */
function asciiPixels(source: Source, light: boolean): Pixels {
  const output = new Uint8ClampedArray(source.pixels.length)
  const paper = light ? 255 : 0

  for (let y = 0; y < source.height; y += 1) {
    for (let x = 0; x < source.width; x += 1) {
      const sx = Math.min(Math.floor(x / 6) * 6 + 3, source.width - 1)
      const sy = Math.min(Math.floor(y / 8) * 8 + 4, source.height - 1)
      const sample = coverIndex(source, sx, sy)
      const luma = source.luma[sample] ?? 0
      const inkDensity = light ? 255 - luma : luma
      const glyph = GLYPHS[Math.floor(Math.sqrt(inkDensity / 255) * 9)] ?? []
      const ink = x % 6 < 5 && y % 8 < 7 && ((glyph[y % 8] ?? 0) & (1 << (4 - (x % 6)))) !== 0
      const pixel = (y * source.width + x) * 4
      const sampled = sample * 4

      for (let color = 0; color < 3; color += 1) {
        const texture = ink ? (source.pixels[sampled + color] ?? 0) : paper

        output[pixel + color] = (source.pixels[pixel + color] ?? 0) * 0.6 + texture * 0.4
      }

      output[pixel + 3] = source.pixels[pixel + 3] ?? 0
    }
  }

  return output
}

/**
 * A 4x4 cell grid of print dots. The dot's radius follows the square root of the cell's luma, so
 * the dot's area rather than its radius tracks brightness; the cell's centre pixel colours it.
 */
function halftonePixels(source: Source, light: boolean): Pixels {
  const output = new Uint8ClampedArray(source.pixels.length)
  const paper = light ? 255 : 0

  output.fill(paper)

  for (let alpha = 3; alpha < output.length; alpha += 4) output[alpha] = 255

  for (let y = 0; y < source.height; y += 4) {
    for (let x = 0; x < source.width; x += 4) {
      const sampledLuma = sampleCover(source, x, y)
      const luma = light ? 255 - sampledLuma : sampledLuma
      const radius = 2 * (0.3 + 0.7 * Math.sqrt(luma / 255))
      const sx = Math.min(x + 2, source.width - 1)
      const sy = Math.min(y + 2, source.height - 1)
      const dot = coverIndex(source, sx, sy) * 4
      const dotAlpha = (source.pixels[dot + 3] ?? 0) / 255

      for (let dy = 0; dy < Math.min(4, source.height - y); dy += 1) {
        for (let dx = 0; dx < Math.min(4, source.width - x); dx += 1) {
          const distance = Math.hypot(dx - 1.5, dy - 1.5)
          const sourcePixel = ((y + dy) * source.width + x + dx) * 4
          const coverage = Math.max(0, Math.min(1, radius + 0.5 - distance)) * dotAlpha

          for (let color = 0; color < 3; color += 1) {
            const texture = (source.pixels[dot + color] ?? 0) * coverage + paper * (1 - coverage)

            output[sourcePixel + color] =
              (source.pixels[sourcePixel + color] ?? 0) * 0.6 + texture * 0.4
          }

          output[sourcePixel + 3] = source.pixels[sourcePixel + 3] ?? 0
        }
      }
    }
  }

  return output
}

/** Every third row dimmed to 0.52 of its brightness; on a light theme those rows are washed out instead. */
function scanlinePixels(source: Source, light: boolean): Pixels {
  const output = new Uint8ClampedArray(source.pixels.length)

  for (let y = 0; y < source.height; y += 1) {
    const gain = y % 3 === 0 ? 0.52 : 1

    for (let x = 0; x < source.width; x += 1) {
      const pixel = (y * source.width + x) * 4

      for (let color = 0; color < 3; color += 1) {
        const value = source.pixels[pixel + color] ?? 0

        output[pixel + color] = light ? value + (255 - value) * (1 - gain) : value * gain
      }

      output[pixel + 3] = source.pixels[pixel + 3] ?? 0
    }
  }

  return output
}

/** Each effect's pixels. `none` and `dither` ignore the theme, which is why they share a cache entry. */
const EFFECTS: Record<BackgroundEffect, Effect> = {
  none: (source) => nonePixels(source),
  dither: (source) => ditherPixels(source),
  ascii: asciiPixels,
  halftone: halftonePixels,
  scanlines: scanlinePixels,
}

async function loadSource(sourceKey: string, bytes: ArrayBuffer): Promise<void> {
  const decoded = await createImageBitmap(new Blob([bytes]))
  const scale = Math.min(1, MAX_SOURCE_SIDE / decoded.width, MAX_SOURCE_SIDE / decoded.height)
  const width = Math.max(1, Math.round(decoded.width * scale))
  const height = Math.max(1, Math.round(decoded.height * scale))
  const canvas = new OffscreenCanvas(width, height)
  const context = canvas.getContext("2d", { willReadFrequently: true })

  if (!context) throw new Error("Unable to prepare the background image.")

  context.drawImage(decoded, 0, 0, width, height)
  decoded.close()

  const pixels = context.getImageData(0, 0, width, height).data
  const luma = new Uint8Array(width * height)

  for (let pixel = 0; pixel < luma.length; pixel += 1) {
    const offset = pixel * 4

    luma[pixel] = Math.round(
      (pixels[offset] ?? 0) * 0.2126 +
        (pixels[offset + 1] ?? 0) * 0.7152 +
        (pixels[offset + 2] ?? 0) * 0.0722,
    )
  }

  sources.set(sourceKey, { width, height, pixels, luma })
  pruneByRevision(sources)
}

async function render(sourceKey: string, effect: BackgroundEffect, light: boolean): Promise<Blob> {
  const source = sources.get(sourceKey)

  if (!source) throw new Error("Background source is not loaded.")

  const cacheKey = `${sourceKey}:${effect}:${effectThemeKey(effect, light)}`
  const cached = rendered.get(cacheKey)

  if (cached) return cached

  const canvas = new OffscreenCanvas(source.width, source.height)
  const context = canvas.getContext("2d")

  if (!context) throw new Error("Unable to render the background effect.")

  const pixels = EFFECTS[effect](source, light)

  context.putImageData(new ImageData(pixels, source.width, source.height), 0, 0)

  const blob = await canvas.convertToBlob({ type: "image/png" })

  rendered.set(cacheKey, blob)
  pruneByRevision(rendered)

  return blob
}

async function handle(request: WorkerRequest): Promise<void> {
  try {
    if (request.kind === "load") {
      await loadSource(request.sourceKey, request.bytes)
      reply(request.id)
    } else {
      reply(request.id, await render(request.sourceKey, request.effect, request.light))
    }
  } catch (error) {
    replyError(request.id, error instanceof Error ? error.message : String(error))
  }
}

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  void handle(event.data)
})
