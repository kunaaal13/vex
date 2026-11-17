import type { OrbSculpture } from "@vex/core/protocol/bot-avatars"

interface Particle {
  x: number
  y: number
  z: number
  r: number
  a: number
}

/** A depth-sorted point cloud for the avatar renderer. */
export interface SculptureFrame {
  dots: Particle[]
}

const TAU = Math.PI * 2

/** Each approved sculpture returns to its initial pose after twelve seconds. */
export const SCULPTURE_CYCLE_SECONDS = 12

/** The approved Bloom and Signal geometry for production avatars. */
export function sculptureFrame(sculpture: OrbSculpture, seconds = 0): SculptureFrame {
  const phase = (seconds / SCULPTURE_CYCLE_SECONDS) * TAU
  const dots: Particle[] = []

  function point(x: number, y: number, z: number, radius = 0.43, light = 1) {
    // Bloom faces forward so paired petals keep equal spacing; pitch retains their depth.
    const yaw = sculpture === "bloom" ? 0 : -0.28
    const pitch = 0.19
    const dx = x * Math.cos(yaw) + z * Math.sin(yaw)
    const depth = z * Math.cos(yaw) - x * Math.sin(yaw)
    const dy = y * Math.cos(pitch) - depth * Math.sin(pitch)
    const dz = depth * Math.cos(pitch) + y * Math.sin(pitch)
    const perspective = 1 + dz / 160

    dots.push({
      x: 32 + dx * perspective,
      y: 32 + dy * perspective,
      z: dz,
      r: radius * (0.9 + (dz + 24) / 100),
      a: Math.min(1, (0.28 + ((dz + 28) / 56) * 0.65) * light),
    })
  }

  switch (sculpture) {
    case "signal": {
      for (let column = 0; column < 15; column++) {
        const x = (column - 7) * 2.8
        const envelope = Math.sqrt(1 - (x / 23) ** 2)
        const height = (12 + 5 * Math.sin(column * 0.45 - phase)) * envelope

        for (let row = 0; row < 19; row++) {
          for (let layer = 0; layer < 3; layer++) {
            point(
              x,
              (row / 18 - 0.5) * height * 2,
              (layer - 1) * 5 + Math.cos(column * 0.3) * 3,
              row === 0 || row === 18 ? 0.6 : 0.36,
            )
          }
        }
      }

      break
    }

    case "bloom": {
      for (let petal = 0; petal < 5; petal++) {
        const turn = (petal / 5) * TAU - Math.PI / 2
        const opening = 1 + 0.17 * Math.sin(phase)

        for (let row = 0; row < 26; row++) {
          const u = row / 25
          const length = 4 + Math.sin((u * Math.PI) / 2) * 17.5 * opening
          const width = Math.sin(u * Math.PI) * 7

          for (let column = 0; column < 9; column++) {
            const v = (column - 4) / 4

            point(
              Math.cos(turn) * length - Math.sin(turn) * v * width,
              Math.sin(turn) * length + Math.cos(turn) * v * width,
              Math.sin(u * Math.PI) * 8 * (1 - v * v),
              0.36,
            )
          }
        }
      }

      point(0, 0, 3, 1.4)
      break
    }
  }

  dots.sort((a, b) => a.z - b.z)

  return { dots }
}
