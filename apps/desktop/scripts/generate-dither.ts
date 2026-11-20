import { deflateSync, inflateSync } from "node:zlib"

const WIDTH = 720
const HEIGHT = 450
const CELL_SIZE = 2
const BAYER = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
] as const

type Point = readonly [position: number, height: number]
type Ridge = readonly [Point, ...Point[]]

const FAR: Ridge = [
  [0, 0.7],
  [0.08, 0.61],
  [0.14, 0.64],
  [0.25, 0.57],
  [0.31, 0.62],
  [0.39, 0.55],
  [0.48, 0.6],
  [0.58, 0.49],
  [0.64, 0.46],
  [0.7, 0.51],
  [0.76, 0.41],
  [0.82, 0.29],
  [0.86, 0.36],
  [0.91, 0.4],
  [1, 0.32],
]
const MIDDLE: Ridge = [
  [0, 0.81],
  [0.09, 0.75],
  [0.14, 0.78],
  [0.22, 0.71],
  [0.28, 0.75],
  [0.36, 0.69],
  [0.43, 0.73],
  [0.52, 0.63],
  [0.57, 0.66],
  [0.69, 0.55],
  [0.73, 0.59],
  [0.79, 0.48],
  [0.82, 0.51],
  [0.89, 0.42],
  [0.96, 0.51],
  [1, 0.47],
]
const NEAR: Ridge = [
  [0, 0.89],
  [0.09, 0.84],
  [0.18, 0.88],
  [0.27, 0.82],
  [0.35, 0.86],
  [0.43, 0.8],
  [0.5, 0.85],
  [0.62, 0.74],
  [0.67, 0.78],
  [0.74, 0.68],
  [0.79, 0.71],
  [0.86, 0.62],
  [0.9, 0.64],
  [0.95, 0.56],
  [1, 0.61],
]
const FRONT: Ridge = [
  [0, 0.98],
  [0.15, 0.95],
  [0.22, 0.97],
  [0.34, 0.91],
  [0.44, 0.93],
  [0.53, 0.88],
  [0.62, 0.92],
  [0.73, 0.83],
  [0.8, 0.86],
  [0.87, 0.78],
  [0.94, 0.8],
  [1, 0.74],
]

function ridgeHeight(x: number, ridge: Ridge): number {
  let [leftX, leftY] = ridge[0]

  for (const [rightX, rightY] of ridge.slice(1)) {
    if (x <= rightX) return leftY + ((rightY - leftY) * (x - leftX)) / (rightX - leftX)

    leftX = rightX
    leftY = rightY
  }

  return leftY
}

interface TerrainColumn {
  x: number
  far: number
  middle: number
  near: number
  front: number
}

function terrainColumn(index: number): TerrainColumn {
  const x = index / (WIDTH - 1)
  const grain = 0.004 * Math.sin(177 * x) + 0.002 * Math.sin(387 * x) + 0.001 * Math.sin(723 * x)

  return {
    x,
    far: ridgeHeight(x, FAR) + grain,
    middle: ridgeHeight(x, MIDDLE) + grain,
    near: ridgeHeight(x, NEAR) + grain,
    front: ridgeHeight(x, FRONT) + grain,
  }
}

function densityAt({ x, far, middle, near, front }: TerrainColumn, y: number): number {
  const halo = Math.exp(-(((x - 0.79) / 0.19) ** 2 + ((y - 0.44) / 0.36) ** 2))

  if (y > front)
    return 0.12 + 0.2 * x + 0.09 * Math.sin(45 * x - 62 * y) * Math.sin(53 * x + 17 * y)

  if (y > near) {
    const facet = Math.max(0, Math.sin(64 * x - 41 * y + 1.25 * Math.sin(24 * x + 33 * y)))

    return 0.25 + 0.27 * x + 0.2 * facet + 0.06 * Math.sin(81 * x + 53 * y)
  }

  if (y > middle)
    return 0.09 + 0.18 * halo + 0.08 * Math.sin(45 * x - 49 * y + 0.9 * Math.sin(53 * x + 11 * y))

  if (y > far)
    return 0.16 + 0.28 * halo + 0.08 * Math.sin(59 * x - 30 * y) * Math.sin(24 * x + 37 * y)

  return halo * (0.16 + 0.04 * Math.sin(14 * x + 8 * y + 0.8 * Math.cos(11 * x - 8 * y)))
}

function inkAt(column: TerrainColumn, x: number, y: number): boolean {
  const vertical = y / (HEIGHT - 1)
  const horizontal = column.x
  const focus =
    1 - 0.67 * Math.exp(-(((horizontal - 0.51) / 0.26) ** 2 + ((vertical - 0.46) / 0.3) ** 2))
  const visibility =
    (0.47 + 0.53 * Math.min(1, horizontal * 2)) * (0.6 + 0.4 * Math.min(1, (1 - vertical) * 4))
  const threshold = BAYER[y % 4]?.[x % 4] ?? 0

  return densityAt(column, vertical) * focus * visibility > (threshold + 0.5) / 16
}

function pngChunk(name: string, data: Uint8Array): Buffer {
  const chunk = Buffer.alloc(data.length + 12)

  chunk.writeUInt32BE(data.length, 0)
  chunk.write(name, 4, "ascii")
  chunk.set(data, 8)
  chunk.writeUInt32BE(Bun.hash.crc32(chunk.subarray(4, -4)), chunk.length - 4)

  return chunk
}

/** Builds the original dither mask, with two pixels per Bayer cell. */
function renderMask(): Buffer {
  // One-bit grayscale, with an unfiltered row byte and black marked as transparent.
  const stride = 1 + Math.ceil((WIDTH * CELL_SIZE) / 8)
  const rows = Buffer.alloc(stride * HEIGHT * CELL_SIZE)
  const columns = Array.from({ length: WIDTH }, (_, index) => terrainColumn(index))

  for (let y = 0; y < HEIGHT; y++) {
    const start = y * CELL_SIZE * stride

    for (const [x, column] of columns.entries()) {
      if (!inkAt(column, x, y)) continue

      const byte = start + 1 + Math.floor(x / 4)

      rows[byte] = (rows[byte] ?? 0) | (0b11 << (6 - 2 * (x % 4)))
    }

    rows.copyWithin(start + stride, start, start + stride)
  }

  const header = Buffer.alloc(13)

  header.writeUInt32BE(WIDTH * CELL_SIZE, 0)
  header.writeUInt32BE(HEIGHT * CELL_SIZE, 4)
  header[8] = 1

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("tRNS", Buffer.alloc(2)),
    pngChunk("IDAT", deflateSync(rows, { level: 9 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
}

const output = new URL("../src/renderer/shared/assets/backgrounds/dither.png", import.meta.url)
const mask = renderMask()

function uncompressedMask(png: Buffer): Buffer {
  const chunks = [png.subarray(0, 8)]
  let start = 8

  while (start < png.length) {
    const length = png.readUInt32BE(start)
    const end = start + length + 12
    const name = png.toString("ascii", start + 4, start + 8)

    if (end > png.length) throw new Error("The dither PNG has an incomplete chunk.")

    chunks.push(
      name === "IDAT"
        ? pngChunk(name, inflateSync(png.subarray(start + 8, end - 4)))
        : png.subarray(start, end),
    )
    start = end
  }

  return Buffer.concat(chunks)
}

if (Bun.argv.includes("--check")) {
  const current = Buffer.from(await Bun.file(output).arrayBuffer())

  // zlib builds can compress the same rows differently. Check the PNG metadata and every pixel.
  if (!uncompressedMask(current).equals(uncompressedMask(mask)))
    throw new Error("Regenerate dither.png with generate-dither.ts.")
} else {
  await Bun.write(output, mask)
}
