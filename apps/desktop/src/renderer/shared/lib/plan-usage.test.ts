import { expect, test } from "bun:test"

import { mergePlanReadings, resetsIn, usageTone } from "./plan-usage"

test("usageTone bands the percent left", () => {
  expect(usageTone(80)).toBe("healthy")
  expect(usageTone(50)).toBe("fair")
  expect(usageTone(20)).toBe("low")
  expect(usageTone(5)).toBe("critical")
})

test("resetsIn says when a window resets", () => {
  const now = 0

  expect(resetsIn(null, now)).toBeNull()
  expect(resetsIn(30_000, now)).toBe("in 1m")
  expect(resetsIn(130 * 60_000, now)).toBe("in 2h 10m")
  expect(resetsIn((4 * 1440 + 180) * 60_000, now)).toBe("in 4d 3h")
  expect(resetsIn(-5, now)).toBe("now")
})

test("mergePlanReadings prefers a reading with numbers, this computer's on a tie", () => {
  const ok = { status: "ok" as const, plan: "max", windows: [], lines: [] }

  const merged = mergePlanReadings(
    [
      { engineId: "claude-code", ...ok },
      { engineId: "codex", status: "signed-out", plan: null, windows: [], lines: [] },
    ],
    [
      { engineId: "claude-code", ...ok, plan: "pro" },
      { engineId: "codex", status: "stale", plan: null, windows: [], lines: [] },
    ],
  )

  expect(merged.map((entry) => [entry.engineId, entry.status, entry.source, entry.plan])).toEqual([
    ["claude-code", "ok", "computer", "max"],
    ["codex", "stale", "cloud", null],
  ])
  expect(mergePlanReadings([], [])[0]).toMatchObject({ status: "signed-out", source: null })
})
