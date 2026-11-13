import { afterEach, expect, test } from "bun:test"

import { discardDrafts, readDraft, saveDraft } from "./drafts"

afterEach(() => {
  discardDrafts("writer")
  discardDrafts("relaunched")
})

test("drafts reach storage when the page goes away, and leave it on sign-out", () => {
  saveDraft("writer", "bot:1:2", "half a thought")
  window.dispatchEvent(new window.Event("pagehide"))

  expect(window.localStorage.getItem("kriyabot-drafts:writer")).toContain("half a thought")

  discardDrafts("writer")

  expect(window.localStorage.getItem("kriyabot-drafts:writer")).toBeNull()
  expect(readDraft("writer", "bot:1:2")).toBe("")
})

test("a relaunch reads the account's stored drafts", () => {
  window.localStorage.setItem(
    "kriyabot-drafts:relaunched",
    JSON.stringify({ v: 1, drafts: { "room:3": { text: "still here", savedAt: Date.now() } } }),
  )

  expect(readDraft("relaunched", "room:3")).toBe("still here")
  expect(readDraft("writer", "room:3")).toBe("")
})
