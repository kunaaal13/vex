import { expect, test } from "bun:test"

import { isOutdatedClient } from "./client-version"

test("isOutdatedClient compares desktop versions and ignores other clients", () => {
  expect(isOutdatedClient("desktop/0.0.9", "0.1.0")).toBe(true)
  expect(isOutdatedClient("desktop/0.1.0", "0.1.0")).toBe(false)
  expect(isOutdatedClient("desktop/1.0.0", "0.9.9")).toBe(false)
  expect(isOutdatedClient("desktop/0.10.0", "0.9.0")).toBe(false)
  expect(isOutdatedClient(undefined, "9.9.9")).toBe(false)
  expect(isOutdatedClient("expo/0.0.1", "9.9.9")).toBe(false)
})
