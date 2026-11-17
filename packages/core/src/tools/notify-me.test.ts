import { expect, test } from "bun:test"

import { NOTIFY_ME_PUSH_GAP_MS, notifyMeMessage, notifyPushAllowed } from "./notify-me"

test("notify_me pushes at most once per gap in a chat", () => {
  expect(notifyPushAllowed(undefined, 1_000)).toBe(true)
  expect(notifyPushAllowed(1_000, 1_000 + NOTIFY_ME_PUSH_GAP_MS - 1)).toBe(false)
  expect(notifyPushAllowed(1_000, 1_000 + NOTIFY_ME_PUSH_GAP_MS)).toBe(true)
})

test("notifyMeMessage reads the message from a logged call's input", () => {
  expect(notifyMeMessage(JSON.stringify({ message: " Half done. " }))).toBe("Half done.")
  expect(notifyMeMessage(JSON.stringify({ text: "x" }))).toBeNull()
  expect(notifyMeMessage("{not json")).toBeNull()
})
