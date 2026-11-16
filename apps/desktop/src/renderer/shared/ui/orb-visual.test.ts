import { describe, expect, it } from "bun:test"

import { OrbFamily, orbOfLook, VECTOR_ORB, type BotLook } from "@vex/protocol/bot-avatars"

import {
  GEOMETRY,
  geometry,
  LEGACY_GEOMETRY,
  legacyGeometry,
  LEGACY_VARIANTS,
  orbVisualFor,
  TINT_COLORS,
  VARIANTS,
} from "./orb-visual"

describe("orb geometry space", () => {
  it("has twelve pairwise-distinct geometry entries for every family", () => {
    expect(OrbFamily.options.length).toBe(8)

    for (const family of OrbFamily.options) {
      const entries = GEOMETRY[family]

      expect(entries).toBeDefined()
      expect(entries.length).toBe(12)

      const seen = new Set(entries.map((entry) => JSON.stringify(entry)))

      expect(seen.size).toBe(12)
    }
  })

  it("maps every variant and detail to geometry and spans over 100 visual signatures", () => {
    const signatures = new Set<string>()

    for (const family of OrbFamily.options) {
      for (let variant = 0; variant < 8; variant++) {
        for (let detail = 0; detail < 6; detail++) {
          const options = geometry(family, variant, detail)

          expect(Object.keys(options).length).toBeGreaterThan(0)

          const settings = VARIANTS[variant % VARIANTS.length]

          expect(settings).toBeDefined()
          signatures.add(JSON.stringify(settings) + JSON.stringify(options))
        }
      }
    }

    expect(signatures.size).toBeGreaterThan(100)
  })

  it("returns no geometry for the composing state", () => {
    expect(geometry("composing", 0, 0)).toEqual({})
  })

  it("gives every listening geometry at least two rings", () => {
    for (const entry of GEOMETRY.listening) {
      expect(entry.rings).toBeGreaterThanOrEqual(2)
    }
  })

  it("caps every breathing band multiplier at seven", () => {
    for (const entry of GEOMETRY.breathing) {
      expect(entry.bandMul).toBeLessThanOrEqual(7)
    }
  })

  it("keeps eight distinct variant settings", () => {
    expect(VARIANTS.length).toBe(8)
    expect(new Set(VARIANTS.map((entry) => JSON.stringify(entry))).size).toBe(8)
  })
})

describe("legacy geometry", () => {
  it("keeps the original four variants and seven-entry tables", () => {
    expect(LEGACY_VARIANTS).toEqual([
      { dots: 1, dotSize: 1 },
      { dots: 0.7, dotSize: 1.25 },
      { dots: 1.35, dotSize: 0.85 },
      { dots: 0.9, dotSize: 1.05 },
    ])

    for (const family of OrbFamily.options) {
      expect(LEGACY_GEOMETRY[family].length).toBe(7)
    }
  })

  it("returns no geometry for the original first four variants without detail", () => {
    for (let variant = 0; variant < 4; variant++) {
      expect(legacyGeometry("weaving", variant, 0)).toEqual({})
    }
  })

  it("indexes the original table from the fifth variant", () => {
    expect(legacyGeometry("weaving", 4, 0)).toEqual({ turns: 1 })
    expect(legacyGeometry("weaving", 5, 0)).toEqual({ turns: 2 })
  })

  it("uses detail to pick geometry for the original four variants", () => {
    expect(legacyGeometry("weaving", 1, 1)).toEqual({ turns: 4 })
    expect(legacyGeometry("weaving", 1, 2)).toEqual({ turns: 5 })
  })

  it("uses detail to pick geometry for the later variants", () => {
    expect(legacyGeometry("weaving", 5, 1)).toEqual({ turns: 6 })
    expect(legacyGeometry("weaving", 4, 3)).toEqual({ turns: 8 })
  })
})

describe("orbVisualFor", () => {
  it("returns Vector's composing look unchanged with no tint", () => {
    const visual = orbVisualFor(VECTOR_ORB)

    expect(visual.state).toBe("composing")
    expect(visual.variant).toBe(0)
    expect(visual.detail).toBe(0)
    expect(visual.finish).toBe("stock")
    expect(visual.tint).toBeUndefined()
    expect(visual.settings).toEqual({ dots: 1, dotSize: 1 })
  })

  it("renders a legacy face with the original settings and no geometry", () => {
    const legacy: BotLook = {
      shape: "circle",
      color: "#e0563f",
      trim: "#93a6c8",
      screen: "#e8f2ff",
      antenna: false,
    }

    // orbOfLook gives this face a variant of 1 (preset weaving-2).
    expect(orbOfLook(legacy).preset).toBe("weaving-2")

    const visual = orbVisualFor(legacy)

    expect(visual.variant).toBe(1)
    expect(visual.settings).toEqual({ dots: 0.7, dotSize: 1.25 })
    expect(visual.options).toEqual({})
    expect(visual.tint).toBeUndefined()
  })

  it("renders a saved legacy orb with the exact original settings and geometry", () => {
    const legacy: BotLook = { kind: "orb", preset: "weaving-6", finish: "stock" }

    const visual = orbVisualFor(legacy)

    expect(visual.variant).toBe(5)
    expect(visual.detail).toBe(0)
    expect(visual.settings).toEqual({ dots: 0.7, dotSize: 1.25 })
    expect(visual.options).toEqual({ turns: 2 })
  })

  it("renders a tinted orb with the expanded settings and geometry", () => {
    const tinted: BotLook = { kind: "orb", preset: "weaving-6", finish: "stock", tint: "azure" }

    const visual = orbVisualFor(tinted)

    expect(visual.tint).toBe("azure")
    expect(visual.settings).toEqual(VARIANTS[5])
    expect(visual.options).toEqual({ turns: 6 })
  })

  it("renders a saved orb with detail but no tint at the exact original geometry", () => {
    const detailed: BotLook = { kind: "orb", preset: "weaving-6", finish: "stock", detail: 1 }

    const visual = orbVisualFor(detailed)

    expect(visual.detail).toBe(1)
    expect(visual.settings).toEqual(LEGACY_VARIANTS[1])
    // Variant 5 with detail 1 indexes LEGACY_GEOMETRY.weaving at 1 + 3 = 4.
    expect(visual.options).toEqual({ turns: 6 })
  })

  it("drops the dead dots multiplier for geometry-overriding families", () => {
    const tinted: BotLook = { kind: "orb", preset: "listening-6", finish: "stock", tint: "azure" }

    const visual = orbVisualFor(tinted)

    expect(visual.settings).toEqual({ dots: 1, dotSize: VARIANTS[5].dotSize })
    expect(visual.options).toEqual({ rings: 5, lonDensity: 12 })
  })

  it("keeps the dots multiplier where the engine reads it", () => {
    for (const family of ["working", "searching", "solving", "listening", "connecting"] as const) {
      const tinted: BotLook = { kind: "orb", preset: `${family}-6`, finish: "stock", tint: "azure" }

      expect(orbVisualFor(tinted).settings.dots).toBe(1)
    }

    for (const family of ["weaving", "breathing", "shaping"] as const) {
      const tinted: BotLook = { kind: "orb", preset: `${family}-6`, finish: "stock", tint: "azure" }

      expect(orbVisualFor(tinted).settings.dots).toBe(VARIANTS[5]?.dots)
    }
  })
})

describe("TINT_COLORS", () => {
  it("maps each OrbTint to a distinct, tasteful hex colour", () => {
    expect(TINT_COLORS).toEqual({
      slate: "#9aa4b2",
      azure: "#4a90e2",
      teal: "#2fb6a8",
      jade: "#4cae6b",
      amber: "#e0a23c",
      rose: "#d9607a",
      violet: "#9a72d6",
      lime: "#9dc446",
    })

    expect(TINT_COLORS.slate).toBe("#9aa4b2")

    const colors = Object.values(TINT_COLORS)

    expect(colors.length).toBe(8)
    expect(new Set(colors).size).toBe(colors.length)

    for (const color of colors) {
      expect(color).toMatch(/^#[0-9a-f]{6}$/i)
    }
  })
})
