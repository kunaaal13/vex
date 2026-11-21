import { expect, test } from "bun:test"

import { timeAgo } from "./relative-time"

test("a past moment reads as how long ago, in the largest whole unit", () => {
  const now = Date.UTC(2026, 10, 20, 12)

  expect(timeAgo(now - 10_000, now)).toBe("just now")
  expect(timeAgo(now - 4 * 60_000, now)).toBe("4m ago")
  expect(timeAgo(now - 2 * 3_600_000, now)).toBe("2h ago")
  expect(timeAgo(now - 3 * 86_400_000, now)).toBe("3d ago")
})
