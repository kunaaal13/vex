import { expect, test } from "bun:test"
import { createHash } from "node:crypto"

import { OrbSculpture } from "@vex/core/bots/avatars"

import { sculptureFrame, SCULPTURE_CYCLE_SECONDS } from "./avatar-sculptures"

test("each full animation stays finite, visible, depth sorted and within the avatar bounds", () => {
  for (const design of OrbSculpture.options) {
    for (let seconds = 0; seconds <= SCULPTURE_CYCLE_SECONDS; seconds += 0.5) {
      const frame = sculptureFrame(design, seconds)
      let depth = -Infinity

      for (const dot of frame.dots) {
        for (const value of [dot.x, dot.y, dot.z, dot.r, dot.a])
          expect(Number.isFinite(value)).toBe(true)

        expect(dot.r).toBeGreaterThan(0)
        expect(dot.a).toBeGreaterThan(0)
        expect(dot.a).toBeLessThanOrEqual(1)
        expect(dot.x - dot.r).toBeGreaterThan(0)
        expect(dot.y - dot.r).toBeGreaterThan(0)
        expect(dot.x + dot.r).toBeLessThan(64)
        expect(dot.y + dot.r).toBeLessThan(64)
        expect(dot.z).toBeGreaterThanOrEqual(depth)
        depth = dot.z
      }
    }
  }
})

test("every identity actually animates and closes its twelve-second loop without a jump", () => {
  for (const design of OrbSculpture.options) {
    const start = sculptureFrame(design)
    const end = sculptureFrame(design, SCULPTURE_CYCLE_SECONDS)
    const moving = sculptureFrame(design, 2.7)

    expect(moving).not.toEqual(start)
    expect(end.dots.length).toBe(start.dots.length)

    for (const [index, dot] of start.dots.entries()) {
      const last = end.dots[index]

      expect(last).toBeDefined()
      expect(last?.x).toBeCloseTo(dot.x, 8)
      expect(last?.y).toBeCloseTo(dot.y, 8)
      expect(last?.r).toBeCloseTo(dot.r, 8)
      expect(last?.a).toBeCloseTo(dot.a, 8)
    }
  }
})

/** Frames are hashed at nine decimals: raw doubles carry last-bit libm differences between macOS and Linux. */
const quantize = (value: number) => Number(value.toFixed(9))

test("approved Bloom and Signal retain their exact animation frames", () => {
  const approved = {
    signal: "04701ae16e25648786ba14e3e7a5998d65a9cfcb1dc79368df30a97bc656e91a",
    bloom: "36ffd19c59f936a1add6fe99571ed5e8cfba8e56a090185dce30a773f66e29d0",
  }

  for (const design of OrbSculpture.options) {
    const frames = [0, 1, 3, 6, 9, 12].map((time) => sculptureFrame(design, time))
    const digest = createHash("sha256")
      .update(
        JSON.stringify(frames, (_key, value) =>
          typeof value === "number" ? quantize(value) : value,
        ),
      )
      .digest("hex")

    expect(digest).toBe(approved[design])
  }
})

test("Bloom's lower petals stay balanced around the center throughout the loop", () => {
  for (let seconds = 0; seconds <= SCULPTURE_CYCLE_SECONDS; seconds += 0.5) {
    const { dots } = sculptureFrame("bloom", seconds)
    const positions = new Set(
      dots.map((dot) => `${dot.x.toFixed(6)},${dot.y.toFixed(6)},${dot.z.toFixed(6)}`),
    )
    let lowerParticles = 0

    for (const dot of dots) {
      if (dot.y <= 32) continue

      lowerParticles++
      expect(
        positions.has(`${(64 - dot.x).toFixed(6)},${dot.y.toFixed(6)},${dot.z.toFixed(6)}`),
      ).toBe(true)
    }

    expect(lowerParticles).toBeGreaterThan(400)
  }
})
