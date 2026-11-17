import { describe, expect, test } from "bun:test"

import { runOutcome, DAILY_PUSH_CAP, pushAllowed, pushCapNote } from "./run-rules"

describe("runOutcome", () => {
  test("a failed turn is failed, whatever it said", () => {
    expect(runOutcome({ failed: true, reply: "partial answer", blocked: true })).toBe("failed")
  })

  test("a block counts only when the run said nothing", () => {
    expect(runOutcome({ failed: false, reply: "", blocked: true })).toBe("blocked")
    expect(runOutcome({ failed: false, reply: "  \n", blocked: true })).toBe("blocked")
  })

  test("a reply after a blocked call is still a reply", () => {
    expect(
      runOutcome({
        failed: false,
        reply: "I could not send the email: it is blocked.",
        blocked: true,
      }),
    ).toBe("messaged")
  })

  test("a quiet check-in reply is quiet", () => {
    expect(runOutcome({ failed: false, reply: "NOTHING.", blocked: false })).toBe("quiet")
  })

  test("any other reply is messaged", () => {
    expect(runOutcome({ failed: false, reply: "Here is today's summary.", blocked: false })).toBe(
      "messaged",
    )
  })
})

test("background pushes stop at the daily cap, and the prompt says so", () => {
  expect(pushAllowed(DAILY_PUSH_CAP - 1)).toBe(true)
  expect(pushAllowed(DAILY_PUSH_CAP)).toBe(false)
  expect(pushCapNote(DAILY_PUSH_CAP - 1)).toBe("")
  expect(pushCapNote(DAILY_PUSH_CAP)).toContain("will not push")
})
