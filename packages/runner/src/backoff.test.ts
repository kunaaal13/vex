import { expect, test } from "bun:test"

import { retryDelay } from "./backoff"

test("retryDelay doubles, jitters between half and all, and caps at a minute", () => {
  expect(retryDelay(0, () => 0)).toBe(500)
  expect(retryDelay(0, () => 1)).toBe(1000)
  expect(retryDelay(3, () => 1)).toBe(8000)
  expect(retryDelay(20, () => 1)).toBe(60_000)
})
