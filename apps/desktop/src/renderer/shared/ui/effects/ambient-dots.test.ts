import { describe, expect, test } from "bun:test"

import { parseColor } from "./ambient-dots"

/**
 * The field scales its ink up on a light surface, so reading the surface wrong doubles or halves
 * every dot. `--app-content` is an unregistered custom property, which means its computed value is
 * the token stream as written (`#181818`), not a resolved `rgb()`. Reading it with a digit regex
 * turned `#181818` into the fallback white and lit the dark theme at double strength.
 */
describe("ambient field colour parsing", () => {
  const fallback = [255, 255, 255] as const

  test("reads the hex a custom property actually returns", () => {
    expect(parseColor("#181818", fallback)).toEqual([24, 24, 24])
    expect(parseColor("#ffffff", fallback)).toEqual([255, 255, 255])
    expect(parseColor("#1e1e2e", fallback)).toEqual([30, 30, 46])
  })

  test("reads the rgb() a real colour property returns", () => {
    expect(parseColor("rgb(24 24 24)", fallback)).toEqual([24, 24, 24])
    expect(parseColor("rgb(240, 240, 240)", fallback)).toEqual([240, 240, 240])
  })

  test("handles the short hex form and stray whitespace", () => {
    expect(parseColor("  #fff  ", fallback)).toEqual([255, 255, 255])
    expect(parseColor("#000", fallback)).toEqual([0, 0, 0])
  })

  test("falls back only when there is no colour to read", () => {
    expect(parseColor("", fallback)).toEqual(fallback)
    expect(parseColor("not a colour", fallback)).toEqual(fallback)
    expect(parseColor("#12345", fallback)).toEqual(fallback)
  })

  test("a dark surface is not mistaken for a light one", () => {
    // Rec. 601 luma, the same split the component uses.
    const luma = ([red, green, blue]: readonly [number, number, number]) =>
      (red * 299 + green * 587 + blue * 114) / 1000

    expect(luma(parseColor("#181818", fallback))).toBeLessThan(128)
    expect(luma(parseColor("#1e1e2e", fallback))).toBeLessThan(128)
    expect(luma(parseColor("#ffffff", fallback))).toBeGreaterThan(128)
  })
})
