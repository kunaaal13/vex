import { expect, test } from "bun:test"

import { OrbFamily, type OrbLook, VECTOR_ORB } from "@vex/protocol/bot-avatars"
import { scaleRadii } from "thinking-orbs"
import { MODE_FRAMES, resolvePreset } from "thinking-orbs/engine"

import { avatarLook, avatarPixels, avatarProfile, avatarUsesMetal } from "./avatar-frame"

test("bitmap follows displayed size and full device pixel ratio", () => {
  for (const size of [16, 20, 28, 40, 64, 88, 160]) {
    for (const dpr of [1, 1.5, 2, 3]) expect(avatarPixels(size, dpr)).toBe(Math.round(size * dpr))
  }
})

test("Vector retains the canonical composing geometry at full size", () => {
  const preset = resolvePreset("composing", 64)
  const expected = MODE_FRAMES[preset.mode](64, 0.6, scaleRadii(preset.opts, 1.22))

  expect(avatarProfile(VECTOR_ORB, 64).frame(0.6)).toEqual(expected)
})

test("every saved family, variant and detail survives all finishes", () => {
  for (const family of OrbFamily.options) {
    for (let variant = 1; variant <= 8; variant++) {
      for (const detail of [undefined, 1, 2, 3]) {
        const look: OrbLook = {
          kind: "orb",
          preset: `${family}-${variant}`,
          finish: "stock",
          detail,
        }
        const stock = avatarProfile(look, 64).frame(0.6)

        expect(stock.dots.length).toBeGreaterThan(0)

        for (const finish of ["silver", "gold"] as const) {
          const finished = { ...look, finish }

          expect(avatarLook(finished)).toEqual({
            state: family,
            variant: variant - 1,
            detail: detail ?? 0,
            finish,
          })
          expect(avatarProfile(finished, 64).frame(0.6)).toEqual(stock)
        }
      }
    }
  }
})

test("small stock avatars reduce samples without selecting another family", () => {
  for (const family of OrbFamily.options) {
    const look: OrbLook = { kind: "orb", preset: `${family}-1`, finish: "stock" }

    expect(avatarProfile(look, 20).state).toBe(family)
    expect(avatarProfile(look, 20).frame(0.6).dots.length).toBeLessThan(
      avatarProfile(look, 64).frame(0.6).dots.length,
    )
  }
})

test("tiny frequent avatars never allocate a GPU finish", () => {
  expect(avatarUsesMetal(39, true, "gold")).toBe(false)
  expect(avatarUsesMetal(40, true, "gold")).toBe(true)
  expect(avatarUsesMetal(88, false, "silver")).toBe(false)
  expect(avatarUsesMetal(88, true, "stock")).toBe(false)
})
