import { expect, test } from "bun:test"

import { isSessionGone } from "@vex/core/engines/acp-events"

test("isSessionGone is true only when the CLI no longer has the session", () => {
  expect(isSessionGone({ code: -32002, message: "Resource not found" })).toBe(true)
  expect(isSessionGone(new Error("Session abc not found"))).toBe(true)
  expect(isSessionGone(new Error("no rollout found for thread"))).toBe(true)
  expect(isSessionGone(new Error("The CLI took too long to reopen this chat. Try again."))).toBe(
    false,
  )
  expect(isSessionGone(new Error("401 Unauthorized"))).toBe(false)
  expect(isSessionGone(new Error("command not found: rg"))).toBe(false)
})
