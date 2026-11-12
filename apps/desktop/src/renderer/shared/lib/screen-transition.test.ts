import { describe, expect, test } from "bun:test"

import { screenTransition } from "./screen-transition"

describe("screenTransition", () => {
  test("pushes a screen over a tab and pops back to it", () => {
    expect(screenTransition("/inbox", "/bots/b1")).toBe("forward")
    expect(screenTransition("/bots/b1", "/inbox")).toBe("back")
  })

  test("crossfades between tabs and sibling screens", () => {
    expect(screenTransition("/inbox", "/routines")).toBe("tab")
    expect(screenTransition("/bots/b1", "/bots/b2")).toBe("tab")
  })

  test("goes deeper or shallower by path depth", () => {
    expect(screenTransition("/bots/b1", "/bots/b1/settings")).toBe("forward")
    expect(screenTransition("/bots/b1/settings/memory", "/bots/b1")).toBe("back")
  })
})
