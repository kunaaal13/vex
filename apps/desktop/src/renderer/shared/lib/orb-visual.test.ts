import { describe, expect, it } from "bun:test"

import { OrbFamily, orbOfLook, VECTOR_ORB, type BotLook } from "@vex/core/protocol/bot-avatars"

import {
  LEGACY_GEOMETRY,
  legacyGeometry,
  LEGACY_VARIANTS,
  orbVisualFor,
  TINT_COLORS,
} from "./orb-visual"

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
    expect(visual.options).toEqual({})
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

  it("renders a tinted orb with the same legacy settings and geometry, plus its tint", () => {
    const untinted: BotLook = { kind: "orb", preset: "weaving-6", finish: "stock" }
    const tinted: BotLook = { kind: "orb", preset: "weaving-6", finish: "stock", tint: "azure" }

    const plain = orbVisualFor(untinted)
    const visual = orbVisualFor(tinted)

    expect(visual.tint).toBe("azure")
    expect(visual.settings).toEqual(plain.settings)
    expect(visual.settings).toEqual({ dots: 0.7, dotSize: 1.25 })
    expect(visual.options).toEqual(plain.options)
    expect(visual.options).toEqual({ turns: 2 })
  })

  it("renders a saved orb with detail but no tint at the exact original geometry", () => {
    const detailed: BotLook = { kind: "orb", preset: "weaving-6", finish: "stock", detail: 1 }

    const visual = orbVisualFor(detailed)

    expect(visual.detail).toBe(1)
    expect(visual.settings).toEqual(LEGACY_VARIANTS[1])
    // Variant 5 with detail 1 indexes LEGACY_GEOMETRY.weaving at 1 + 3 = 4.
    expect(visual.options).toEqual({ turns: 6 })
  })

  it("gives tinted and untinted orbs the same geometry at every preset and detail", () => {
    for (const family of OrbFamily.options) {
      for (const number of [1, 2, 5, 8]) {
        for (const detail of [0, 1, 2, 3]) {
          const base = {
            kind: "orb" as const,
            preset: `${family}-${number}`,
            finish: "stock" as const,
          }

          const colored = orbVisualFor({ ...base, detail, tint: "violet" })
          const untinted = orbVisualFor({ ...base, detail })

          expect(colored.tint).toBe("violet")
          expect(colored.detail).toBe(detail)
          expect(colored.settings).toEqual(untinted.settings)
          expect(colored.options).toEqual(untinted.options)
        }
      }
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
