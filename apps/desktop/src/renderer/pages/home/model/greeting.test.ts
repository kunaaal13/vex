import { afterEach, describe, expect, mock, spyOn, test } from "bun:test"

import {
  chooseGreeting,
  dayPart,
  formatGreeting,
  greeting,
  greetingPeriod,
  roleLine,
} from "./greeting"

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

describe("greeting period", () => {
  test("splits the day at the right hours", () => {
    expect(greetingPeriod(0)).toBe("late-night")
    expect(greetingPeriod(4)).toBe("late-night")
    expect(greetingPeriod(5)).toBe("early-morning")
    expect(greetingPeriod(7)).toBe("early-morning")
    expect(greetingPeriod(8)).toBe("morning")
    expect(greetingPeriod(11)).toBe("morning")
    expect(greetingPeriod(12)).toBe("afternoon")
    expect(greetingPeriod(16)).toBe("afternoon")
    expect(greetingPeriod(17)).toBe("evening")
    expect(greetingPeriod(20)).toBe("evening")
    expect(greetingPeriod(21)).toBe("night")
    expect(greetingPeriod(23)).toBe("night")
  })
})

describe("choose greeting", () => {
  afterEach(() => mock.restore())

  test("picks a timed line by default", () => {
    spyOn(Math, "random").mockReturnValueOnce(0.5).mockReturnValueOnce(0.5).mockReturnValueOnce(0)

    expect(chooseGreeting("morning", [])).toBe("Good morning, {name}")
  })

  test("skips recently used lines", () => {
    spyOn(Math, "random").mockReturnValueOnce(0.5).mockReturnValueOnce(0.5).mockReturnValueOnce(0)

    expect(chooseGreeting("morning", ["Good morning, {name}"])).toBe("Morning, {name}")
  })

  test("uses gentle lines when asked", () => {
    spyOn(Math, "random").mockReturnValueOnce(0)

    expect(chooseGreeting("morning", [], { focus: "other", gentle: true })).toBe("Hello, {name}")
  })

  test("can pick a focused line", () => {
    spyOn(Math, "random").mockReturnValueOnce(0.1).mockReturnValueOnce(0)

    expect(chooseGreeting("morning", [], { focus: "writing", gentle: false })).toBe(
      "A blank page with backup",
    )
  })
})

describe("format greeting", () => {
  test("fills in a first name", () => {
    expect(formatGreeting("Good morning, {name}", "Ada Lovelace")).toBe("Good morning, Ada")
    expect(formatGreeting("What's the plan, {name}?", "Ada")).toBe("What's the plan, Ada?")
  })

  test("drops the name clause when there is no name", () => {
    expect(formatGreeting("Good morning, {name}", "")).toBe("Good morning")
    expect(formatGreeting("Still up, {name}?", "  ")).toBe("Still up?")
    expect(formatGreeting("What's the plan, {name}?", "")).toBe("What's the plan?")
  })
})
