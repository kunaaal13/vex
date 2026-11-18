import { expect, test } from "bun:test"

import { ApiFailure, describeFailure, SessionExpiredError } from "./failure"

const FALLBACK = "Could not load routines. Try again."

test("a dropped connection says Vex was unreachable and offers the same request again", () => {
  const words = describeFailure(new Error("TypeError: fetch failed"), FALLBACK)

  expect(words).toEqual({
    kind: "network",
    message: "Could not reach Vex. Check your connection, then try again.",
    retry: true,
    signIn: false,
  })
})

test("a closed bot socket reads as unreachable, not as a broken reply", () => {
  const words = describeFailure(new Error("WebSocket connection to the bot closed"), FALLBACK)

  expect(words.kind).toBe("network")
  expect(words.message).not.toContain("WebSocket")
})

test("a busy server asks the person to wait instead of retrying at once", () => {
  expect(describeFailure(new ApiFailure(429, "Too Many Requests"), FALLBACK)).toEqual({
    kind: "busy",
    message: "Vex is handling too much right now. Wait a moment, then try again.",
    retry: true,
    signIn: false,
  })
})

test("a server failure of Vex's own never repeats the server's body", () => {
  const words = describeFailure(new ApiFailure(500, "D1_ERROR: no such column: bot.id"), FALLBACK)

  expect(words.message).toBe("Vex hit an unexpected problem. Try again.")
  expect(words.retry).toBe(true)
})

test("a refusal keeps the API's own words and does not pretend a retry would work", () => {
  const refusal = new ApiFailure(400, "Keep the name to 40 characters or fewer.")

  expect(describeFailure(refusal, FALLBACK)).toEqual({
    kind: "refused",
    message: "Keep the name to 40 characters or fewer.",
    retry: false,
    signIn: false,
  })
})

test("a bodiless refusal still says something the person can act on", () => {
  expect(describeFailure(new ApiFailure(409, ""), FALLBACK).message).toBe(FALLBACK)
})

test("an ended session points at signing in rather than at retrying", () => {
  const words = describeFailure(new SessionExpiredError("/bots/1?thread=2"), FALLBACK)

  expect(words).toEqual({
    kind: "session",
    message: "Your session ended. Sign in again to continue.",
    retry: false,
    signIn: true,
  })
})

test("an unreadable failure falls back to the caller's sentence, with no driver text", () => {
  const cause = new Error(
    "D1_ERROR: UNIQUE constraint failed: user.email -- at /Users/user/vex/apps/api/x.ts:42",
  )

  expect(describeFailure(cause, FALLBACK)).toEqual({
    kind: "unknown",
    message: FALLBACK,
    retry: false,
    signIn: false,
  })
})

test("a caught non-error still yields the caller's sentence", () => {
  expect(describeFailure("boom", FALLBACK).message).toBe(FALLBACK)
})
