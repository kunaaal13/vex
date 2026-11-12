import { expect, test } from "bun:test"

import { resetsIn, usageTone } from "./plan-usage"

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
