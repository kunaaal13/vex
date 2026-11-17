import { expect, test } from "bun:test"

import { STOP_AFTER_MS, turnBudget, UPDATE_AFTER_MS, WRAP_UP_AFTER_MS } from "./turn-budget"

test("quiet for a minute asks for an update; talking resets it", () => {
  expect(turnBudget(UPDATE_AFTER_MS - 1, 0, null)).toBeNull()
  expect(turnBudget(UPDATE_AFTER_MS, 0, null)?.note).toContain("one short line")
  expect(turnBudget(UPDATE_AFTER_MS + 10, 0, 20)).toBeNull()
})

test("three minutes asks to wrap up, five turns tools off", () => {
  expect(turnBudget(WRAP_UP_AFTER_MS, 0, WRAP_UP_AFTER_MS)).toEqual({
    note: expect.stringContaining("three minutes"),
    toolsOff: false,
  })
  expect(turnBudget(STOP_AFTER_MS, 0, STOP_AFTER_MS)).toEqual({
    note: expect.stringContaining("Tools are off"),
    toolsOff: true,
  })
})
