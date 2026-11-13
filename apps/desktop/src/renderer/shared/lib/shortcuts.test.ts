import { describe, expect, test } from "bun:test"

import { keyLabels, SHORTCUT_GROUPS } from "./shortcuts"

describe("shortcuts", () => {
  test("labels keys per platform", () => {
    expect(keyLabels("mod+shift+v", true)).toEqual(["⌘", "⇧", "V"])
    expect(keyLabels("mod+k", false)).toEqual(["Ctrl", "K"])
    expect(keyLabels("arrowup", true)).toEqual(["↑"])
    expect(keyLabels("?", true)).toEqual(["?"])
  })

  test("every shortcut has keys and a label", () => {
    for (const group of SHORTCUT_GROUPS) {
      for (const shortcut of group.shortcuts) {
        expect(shortcut.keys.length).toBeGreaterThan(0)
        expect(shortcut.label.length).toBeGreaterThan(0)
      }
    }
  })
})
