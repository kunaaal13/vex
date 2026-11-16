import { afterEach, expect, test } from "bun:test"

import { discardDrafts, readDraft, readStash, saveDraft, saveStash } from "./drafts"

afterEach(() => {
  discardDrafts("writer")
  discardDrafts("relaunched")
})

test("drafts reach storage when the page goes away, and leave it on sign-out", () => {
  saveDraft("writer", "bot:1:2", "half a thought")
  window.dispatchEvent(new window.Event("pagehide"))

  expect(window.localStorage.getItem("vex-drafts:writer")).toContain("half a thought")

  discardDrafts("writer")

  expect(window.localStorage.getItem("vex-drafts:writer")).toBeNull()
  expect(readDraft("writer", "bot:1:2")).toBe("")
})

test("a relaunch reads the account's stored drafts", () => {
  window.localStorage.setItem(
    "vex-drafts:relaunched",
    JSON.stringify({ v: 1, drafts: { "room:3": { text: "still here", savedAt: Date.now() } } }),
  )

  expect(readDraft("relaunched", "room:3")).toBe("still here")
  expect(readDraft("writer", "room:3")).toBe("")
})

test("a draft written before the rename is still found, and moves to the new key", () => {
  window.localStorage.setItem(
    "kriyabot-drafts:relaunched",
    JSON.stringify({ v: 1, drafts: { "room:9": { text: "from before", savedAt: Date.now() } } }),
  )

  expect(readDraft("relaunched", "room:9")).toBe("from before")
  expect(window.localStorage.getItem("vex-drafts:relaunched")).toContain("from before")
})

test("a stash is kept per account and conversation, apart from the draft", () => {
  saveStash("writer", "bot:1:2", "for later")
  saveDraft("writer", "bot:1:2", "now")

  expect(readStash("writer", "bot:1:2")).toBe("for later")
  expect(readStash("writer", "bot:1:3")).toBe("")
  expect(readStash("relaunched", "bot:1:2")).toBe("")
  expect(readDraft("writer", "bot:1:2")).toBe("now")

  window.dispatchEvent(new window.Event("pagehide"))

  expect(window.localStorage.getItem("vex-stash:writer")).toContain("for later")

  saveStash("writer", "bot:1:2", "")

  expect(readStash("writer", "bot:1:2")).toBe("")
})

test("signing out erases stashes too", () => {
  saveStash("writer", "room:3", "set aside")
  window.dispatchEvent(new window.Event("pagehide"))
  discardDrafts("writer")

  expect(window.localStorage.getItem("vex-stash:writer")).toBeNull()
  expect(readStash("writer", "room:3")).toBe("")
})

test("signing out erases a draft written before the rename, and it does not come back", () => {
  window.localStorage.setItem(
    "kriyabot-drafts:relaunched",
    JSON.stringify({ v: 1, drafts: { "room:5": { text: "private", savedAt: Date.now() } } }),
  )

  // Read once, so the legacy value has been copied to the new key.
  expect(readDraft("relaunched", "room:5")).toBe("private")

  discardDrafts("relaunched")

  // Sign-out is a privacy boundary: reading again must not resurrect it from the old key.
  expect(readDraft("relaunched", "room:5")).toBe("")
})

test("clearing the last draft erases the pre-rename copy, so it cannot come back", () => {
  window.localStorage.setItem(
    "kriyabot-drafts:relaunched",
    JSON.stringify({ v: 1, drafts: { "room:7": { text: "delete me", savedAt: Date.now() } } }),
  )

  expect(readDraft("relaunched", "room:7")).toBe("delete me")

  // The user clears the composer: the store flushes an empty map, which is a deletion.
  saveDraft("relaunched", "room:7", "")
  window.dispatchEvent(new window.Event("pagehide"))

  expect(window.localStorage.getItem("vex-drafts:relaunched")).toBeNull()
  expect(window.localStorage.getItem("kriyabot-drafts:relaunched")).toBeNull()
  expect(readDraft("relaunched", "room:7")).toBe("")
})
