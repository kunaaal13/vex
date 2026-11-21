import { describe, expect, test } from "bun:test"

import { parseInk } from "./ambient-dots"

/**
 * The field draws in `--dot-ink`, and its alpha is the field's strength. The field reads the token
 * through its host's resolved `color`, because the built stylesheet minifies it to hex
 * (`#f2f2f280`), which a parser of the source form missed, leaving the field in its fallback ink.
 */
describe("ambient field ink", () => {
  test("reads the channels and alpha of a resolved colour", () => {
    expect(parseInk("rgba(242, 242, 242, 0.5)")).toEqual({ rgb: [242, 242, 242], alpha: 0.5 })
    expect(parseInk("rgb(46 46 46 / 1)")).toEqual({ rgb: [46, 46, 46], alpha: 1 })
  })

  test("an opaque colour is full strength", () => {
    expect(parseInk("rgb(24 24 24)")).toEqual({ rgb: [24, 24, 24], alpha: 1 })
  })

  test("anything else is not ink, so the field keeps what it had", () => {
    expect(parseInk("")).toBeNull()
    expect(parseInk("#181818")).toBeNull()
    expect(parseInk("not a colour")).toBeNull()
  })
})
