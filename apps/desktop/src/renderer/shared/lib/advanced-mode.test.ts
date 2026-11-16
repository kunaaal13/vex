import { expect, mock, test } from "bun:test"

import {
  currentAdvancedMode,
  readAdvancedMode,
  setAdvancedMode,
  subscribeAdvancedMode,
} from "./advanced-mode"

test("advanced mode defaults off, persists, and notifies the app", () => {
  window.localStorage.removeItem("vex-advanced-mode")
  expect(readAdvancedMode()).toBe(false)
  const changed = mock()
  const unsubscribe = subscribeAdvancedMode(changed)

  setAdvancedMode(true)
  expect(currentAdvancedMode()).toBe(true)
  expect(readAdvancedMode()).toBe(true)
  expect(changed).toHaveBeenCalledTimes(1)
  unsubscribe()
  setAdvancedMode(false)
  expect(readAdvancedMode()).toBe(false)
  expect(changed).toHaveBeenCalledTimes(1)
})
