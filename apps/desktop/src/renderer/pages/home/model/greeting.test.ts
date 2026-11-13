import { describe, expect, test } from "bun:test"

import { dayPart, greeting, roleLine } from "./greeting"

describe("home greeting", () => {
  test("names the part of the day", () => {
    expect(dayPart(5)).toBe("morning")
    expect(dayPart(11)).toBe("morning")
    expect(dayPart(12)).toBe("afternoon")
    expect(dayPart(16)).toBe("afternoon")
    expect(dayPart(17)).toBe("evening")
    expect(dayPart(2)).toBe("evening")
  })

  test("greets by first name, or without one", () => {
    expect(greeting("Ada Lovelace", 9)).toBe("Good morning, Ada")
    expect(greeting("  ", 14)).toBe("Good afternoon")
  })
})

describe("role line", () => {
  test("takes the first line without markdown markers", () => {
    expect(roleLine("\n# You are **Scout**\nMore")).toBe("You are Scout")
    expect(roleLine("- keeps it short")).toBe("keeps it short")
  })

  test("is empty for an empty role", () => {
    expect(roleLine("  \n ")).toBe("")
  })
})
