import { expect, test } from "bun:test"

import { ApiFailure, describeFailure, SessionExpiredError } from "./failure"

const FALLBACK = "Could not load routines. Try again."

test("a failed fetch says the request may already have gone through", () => {
  const words = describeFailure(new Error("TypeError: fetch failed"), FALLBACK)

  expect(words).toEqual({
    kind: "network",
    message: "The connection to Vex dropped, so this may not have gone through. Check first.",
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
    message: "Vex is handling too much right now. Wait a moment, then check the request.",
    signIn: false,
  })
})

test("a server failure of Vex's own never repeats the server's body", () => {
  const words = describeFailure(new ApiFailure(500, "D1_ERROR: no such column: bot.id"), FALLBACK)

  expect(words.message).toBe(
    "Vex hit an unexpected problem, so this may not have gone through. Check first.",
  )
  expect(words.message).not.toContain("D1_ERROR")
})

test("a 500 offers no blind retry, since the write may already have landed", () => {
  const words = describeFailure(new ApiFailure(500, "internal error"), FALLBACK)

  expect(words.message).toContain("may not have gone through")
})

test("a 500 never tells the person to try again within the same breath", () => {
  const words = describeFailure(new ApiFailure(503, "Service Unavailable"), FALLBACK)

  expect(words.message).toBe(
    "Vex hit an unexpected problem, so this may not have gone through. Check first.",
  )
  expect(words.message).not.toContain("Try again")
})

test("a socket that broke mid-write says the write may have landed, and offers no retry", () => {
  const words = describeFailure(new Error("WebSocket connection closed"), FALLBACK)

  // We did reach Vex, so the words never tell the person their connection is the problem, and
  // they never ask for a retry the toast does not offer.
  expect(words.message).toBe(
    "The connection to Vex dropped, so this may not have gone through. Check first.",
  )
  expect(words.message).toContain("may not have gone through")
})

test("a write that timed out is not offered again, since it may have landed", () => {
  const words = describeFailure(
    new Error("RPC call to runRoutineNow timed out after 30000ms"),
    "Could not run the routine. Try again.",
  )

  expect(words.message).toContain("may not have gone through")
  expect(words.message).not.toContain("timed out after")
})

test("a server that gave up before reading the request is safe to try again", () => {
  expect(describeFailure(new ApiFailure(408, "Request Timeout"), FALLBACK).message).toBe(
    "Vex stopped answering, so this may not have gone through. Check first.",
  )
})

test("a timeout is a timeout, never rate limiting", () => {
  const words = describeFailure(new ApiFailure(408, "Request Timeout"), FALLBACK)

  expect(words.kind).toBe("timeout")
  expect(words.message).not.toContain("too much")
})

test("a runner that restarted is the same offline runner the chat reports", () => {
  const words = describeFailure(new Error("The runner restarted before the tool ran"), FALLBACK)

  expect(words.kind).toBe("runner")
  expect(words.message).toBe(
    "Your local runner is not connected. Start it on your computer, then try again.",
  )
})

test("a runner that is offline is not the person's connection, and retrying waits on it", () => {
  const words = describeFailure(
    new Error("MacBook is offline. Start it with: bun run runner"),
    "Could not send.",
  )

  expect(words).toEqual({
    kind: "runner",
    message: "Your local runner is not connected. Start it on your computer, then try again.",
    signIn: false,
  })
})

test("a turned-off account is an account problem, and signing in again cannot fix it", () => {
  const words = describeFailure(new Error("Agent connection closed: Account disabled"), FALLBACK)

  expect(words).toEqual({
    kind: "account",
    message: "Your account is turned off. Ask the owner of this Vex to turn it back on.",
    signIn: false,
  })

  // The bot refusing a turn names it the same way, so the socket and the chat agree.
  expect(describeFailure(new Error("Account disabled"), FALLBACK)).toEqual(words)
})

test("a session that ended on the socket asks for a sign-in, not a reconnect", () => {
  const words = describeFailure(new Error("Agent connection closed: Session ended"), FALLBACK)

  expect(words).toEqual({
    kind: "session",
    message: "Your session ended. Sign in again to continue.",
    signIn: true,
  })
})

test("a refusal keeps the API's own words and does not pretend a retry would work", () => {
  const refusal = new ApiFailure(400, "Keep the name to 40 characters or fewer.")

  expect(describeFailure(refusal, FALLBACK)).toEqual({
    kind: "refused",
    message: "Keep the name to 40 characters or fewer.",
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
    signIn: false,
  })
})

test("a caught non-error still yields the caller's sentence", () => {
  expect(describeFailure("boom", FALLBACK).message).toBe(FALLBACK)
})
