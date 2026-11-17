import { expect, test } from "bun:test"

import {
  captureGreetingContext,
  prepareGreetingCapture,
  readGreetingContext,
  startGreetingSession,
} from "./greeting-context"

test("account teardown clears cached context and rejects in-flight or late accepted submissions", async () => {
  const userId = "privacy-test"
  const stop = startGreetingSession(userId)
  const result = { focus: "planning", gentle: false } as const
  const pending = Promise.withResolvers<typeof result>()

  await captureGreetingContext(userId, "private home request", async () => result)
  expect(readGreetingContext(userId)).toEqual({ focus: "planning", gentle: false })

  const capture = captureGreetingContext(userId, "private home request", () => pending.promise)

  stop()
  pending.resolve(result)
  await capture
  expect(readGreetingContext(userId)).toBeNull()
  expect(window.localStorage.getItem(`vex:greeting-context:${userId}`)).toBeNull()

  let sent = false

  await captureGreetingContext(userId, "late accepted request", async () => {
    sent = true

    return result
  })
  expect(sent).toBe(false)
})

test("corrupt cached data is removed rather than retained", () => {
  const userId = "corrupt-cache"

  window.localStorage.setItem(`vex:greeting-context:${userId}`, "private invalid json")
  expect(readGreetingContext(userId)).toBeNull()
  expect(window.localStorage.getItem(`vex:greeting-context:${userId}`)).toBeNull()
})

test("only a bounded classification is cached, never the submitted home text", async () => {
  const userId = "bounded-cache"
  const stop = startGreetingSession(userId)
  const text = "x".repeat(2500)
  let received = ""

  await captureGreetingContext(userId, text, async (input) => {
    received = input.text

    return { focus: "research", gentle: false }
  })
  expect(received).toHaveLength(2000)
  expect(readGreetingContext(userId)).toEqual({ focus: "research", gentle: false })
  const stored = window.localStorage.getItem(`vex:greeting-context:${userId}`)

  expect(stored).not.toContain("xxx")
  expect(stored).not.toContain('"text":')
  stop()
})

test("expired classifications are deleted at the six-hour boundary", () => {
  const userId = "expired-cache"

  window.localStorage.setItem(
    `vex:greeting-context:${userId}`,
    JSON.stringify({
      context: { focus: "writing", gentle: true },
      at: Date.now() - 6 * 60 * 60 * 1000,
    }),
  )
  expect(readGreetingContext(userId)).toBeNull()
  expect(window.localStorage.getItem(`vex:greeting-context:${userId}`)).toBeNull()
})

test("a late older response cannot replace the latest accepted classification", async () => {
  const userId = "latest-cache"
  const stop = startGreetingSession(userId)
  const older = Promise.withResolvers<{ focus: "planning"; gentle: false }>()
  const first = captureGreetingContext(userId, "old", () => older.promise)

  await captureGreetingContext(userId, "new", async () => ({ focus: "writing", gentle: true }))
  older.resolve({ focus: "planning", gentle: false })
  await first
  expect(readGreetingContext(userId)).toEqual({ focus: "writing", gentle: true })
  stop()
})

test("acceptance after same-account logout and login cannot send or replace the new session context", async () => {
  const userId = "same-account-session"
  const stopOld = startGreetingSession(userId)
  const acceptance = Promise.withResolvers<boolean>()
  let sent = false
  const capture = prepareGreetingCapture(userId, "old session request", async () => {
    sent = true

    return { focus: "planning", gentle: false }
  })
  const submission = (async () => {
    const accepted = await acceptance.promise

    if (accepted) await capture()
  })()

  expect(sent).toBe(false)
  stopOld()
  const stopNew = startGreetingSession(userId)

  const captureNew = prepareGreetingCapture(userId, "new session request", async () => ({
    focus: "writing",
    gentle: true,
  }))

  await captureNew()
  acceptance.resolve(true)
  await submission
  expect(sent).toBe(false)
  expect(readGreetingContext(userId)).toEqual({ focus: "writing", gentle: true })
  stopNew()
})
