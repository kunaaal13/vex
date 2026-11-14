import { describe, expect, test } from "bun:test"

import { botRunsAt, onlyRunsLabel, placeRefusal } from "./bot-place"

const anywhere = { name: "Ada", runnerId: "r1", runsOnly: false }
const onlyR1 = { name: "Ada", runnerId: "r1", runsOnly: true }
const onlyCloud = { name: "Ada", runnerId: null, runsOnly: true }

describe("botRunsAt", () => {
  test("a bot that runs anywhere runs at every place", () => {
    expect(botRunsAt(anywhere, null)).toBe(true)
    expect(botRunsAt(anywhere, "r2")).toBe(true)
  })

  test("a runs-only bot runs at its own place alone", () => {
    expect(botRunsAt(onlyR1, "r1")).toBe(true)
    expect(botRunsAt(onlyR1, "r2")).toBe(false)
    expect(botRunsAt(onlyR1, null)).toBe(false)
    expect(botRunsAt(onlyCloud, null)).toBe(true)
    expect(botRunsAt(onlyCloud, "r1")).toBe(false)
  })
})

describe("onlyRunsLabel", () => {
  test("names the cloud or the computer", () => {
    expect(onlyRunsLabel(null, null)).toBe("Only runs in the cloud")
    expect(onlyRunsLabel("r1", "Studio")).toBe("Only runs on Studio")
    expect(onlyRunsLabel("r1", null)).toBe("Only runs on a removed computer")
  })
})

describe("placeRefusal", () => {
  test("lets a bot run where it may", () => {
    expect(placeRefusal(anywhere, "r2", "Studio")).toBeNull()
    expect(placeRefusal(onlyR1, "r1", "Studio")).toBeNull()
  })

  test("says where a runs-only bot runs and how to change it", () => {
    expect(placeRefusal(onlyR1, null, "Studio")).toBe(
      'Ada only runs on Studio. Turn off "Only run here" in its settings to run it elsewhere.',
    )
    expect(placeRefusal(onlyCloud, "r1", null)).toBe(
      'Ada only runs in the cloud. Turn off "Only run here" in its settings to run it elsewhere.',
    )
    expect(placeRefusal(onlyR1, "r2", null)).toContain("only runs on its own computer")
  })
})
